-- =========================================================
-- MIRAGE — MENSALISTAS (planos mensais com cortes ilimitados)
-- Rode UMA vez no SQL Editor do Supabase (New query → colar → Run).
-- Plano de exemplo: "Mensal Corte" R$ 120/mês (valor fictício,
-- altere depois em Table Editor → plans).
-- =========================================================

create table if not exists plans (
  id text primary key,
  name text not null,
  price numeric(10,2) not null,
  includes text[] not null default '{corte}',   -- serviços cobertos
  max_open int not null default 1,              -- horários marcados ao mesmo tempo
  grace_days int not null default 5,            -- tolerância após o vencimento
  active boolean not null default true
);
insert into plans (id, name, price, includes, max_open, grace_days)
values ('mensal-corte', 'Mensal Corte', 120, '{corte}', 1, 5)
on conflict (id) do nothing;

create table if not exists subscribers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null unique,
  plan_id text not null references plans(id),
  start_date date not null default current_date,
  paid_until date not null default current_date,
  status text not null default 'ativo' check (status in ('ativo','cancelado')),
  created_at timestamptz default now()
);

create table if not exists sub_payments (
  id uuid primary key default gen_random_uuid(),
  subscriber_id uuid not null references subscribers(id) on delete cascade,
  date date not null default current_date,
  amount numeric(10,2) not null,
  method text not null check (method in ('pix','dinheiro','cartao')),
  period_end date not null,
  created_at timestamptz default now()
);

alter table bookings add column if not exists plan boolean default false;
alter table bookings add column if not exists subscriber_id uuid references subscribers(id) on delete set null;

alter table plans        enable row level security;
alter table subscribers  enable row level security;
alter table sub_payments enable row level security;
drop policy if exists plans_admin on plans;
drop policy if exists subs_admin  on subscribers;
drop policy if exists pays_admin  on sub_payments;
create policy plans_admin on plans        for all to authenticated using (is_admin()) with check (is_admin());
create policy subs_admin  on subscribers  for all to authenticated using (is_admin()) with check (is_admin());
create policy pays_admin  on sub_payments for all to authenticated using (is_admin()) with check (is_admin());
grant select, insert, update, delete on plans, subscribers, sub_payments to authenticated;

-- ---------- Site: o WhatsApp digitado é de um mensalista? ----------
-- Devolve só o plano e a situação (nada de nome ou dados pessoais).
create or replace function check_plan(p_phone text)
returns table (plan_name text, includes text[], situacao text, max_open int, abertos int)
language sql stable security definer set search_path = public as $$
  select p.name, p.includes,
         case when not exists (select 1 from sub_payments x where x.subscriber_id = s.id) then 'pendente'
              when s.paid_until >= current_date then 'em_dia'
              when s.paid_until + p.grace_days >= current_date then 'tolerancia'
              else 'vencido' end,
         p.max_open,
         (select count(*)::int from bookings b where b.subscriber_id = s.id and b.status = 'agendado'
            and b.date >= (now() at time zone 'America/Sao_Paulo')::date)
    from subscribers s join plans p on p.id = s.plan_id
   where s.phone = regexp_replace(coalesce(p_phone,''), '\D', '', 'g') and s.status = 'ativo';
$$;
grant execute on function check_plan(text) to anon, authenticated;

-- ---------- Agendamento: mensalista em dia não paga o corte ----------
create or replace function create_booking(p_date date, p_time text, p_service text, p_name text, p_phone text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_min int; v_price numeric; v_start int; v_end int; v_id uuid;
  v_phone text := left(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 13);
  v_sub record; v_open int; v_plan boolean := false;
begin
  if p_date < (now() at time zone 'America/Sao_Paulo')::date then raise exception 'DATA_INVALIDA'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'NOME_INVALIDO'; end if;
  if p_time !~ '^\d{2}:\d{2}$' then raise exception 'HORA_INVALIDA'; end if;
  select minutes, price into v_min, v_price from services where id = p_service;
  if v_min is null then raise exception 'SERVICO_INVALIDO'; end if;

  perform pg_advisory_xact_lock(hashtext(p_date::text));
  v_start := tmin(p_time); v_end := v_start + v_min;

  if exists (select 1 from bookings b join services s on s.id = b.service
             where b.date = p_date and b.status <> 'cancelado'
               and v_start < tmin(b.time) + s.minutes and v_end > tmin(b.time))
     or exists (select 1 from blocks k where k.date = p_date
               and tmin(k.time) >= v_start - 29 and tmin(k.time) < v_end)
  then raise exception 'HORARIO_OCUPADO'; end if;

  -- Mensalista?
  select s.id, p.includes, p.max_open,
         (s.paid_until + p.grace_days >= p_date
          and exists (select 1 from sub_payments x where x.subscriber_id = s.id)) as coberto
    into v_sub
    from subscribers s join plans p on p.id = s.plan_id
   where s.phone = v_phone and s.status = 'ativo';
  if v_sub.id is not null and p_service = any(v_sub.includes) and v_sub.coberto then
    select count(*) into v_open from bookings
     where subscriber_id = v_sub.id and status = 'agendado'
       and date >= (now() at time zone 'America/Sao_Paulo')::date;
    if v_open >= v_sub.max_open then raise exception 'PLANO_LIMITE'; end if;
    v_price := 0; v_plan := true;
  end if;

  insert into bookings (date, time, service, price, name, phone, plan, subscriber_id)
  values (p_date, p_time, p_service, v_price, left(trim(p_name), 80), v_phone, v_plan,
          case when v_plan then v_sub.id end)
  returning id into v_id;
  return v_id;
end $$;
grant execute on function create_booking(date, text, text, text, text) to anon, authenticated;

-- ---------- Painel: registrar pagamento (renova 1 mês e lança no Financeiro) ----------
create or replace function register_payment(p_sub uuid, p_method text, p_amount numeric, p_date date)
returns date
language plpgsql security definer set search_path = public as $$
declare v_sub record; v_until date;
begin
  if not is_admin() then raise exception 'SEM_PERMISSAO'; end if;
  select s.*, p.name as plan_name into v_sub from subscribers s join plans p on p.id = s.plan_id where s.id = p_sub;
  if v_sub.id is null then raise exception 'MENSALISTA_INVALIDO'; end if;
  v_until := (greatest(v_sub.paid_until, p_date) + interval '1 month')::date;
  update subscribers set paid_until = v_until, status = 'ativo' where id = p_sub;
  insert into sub_payments (subscriber_id, date, amount, method, period_end) values (p_sub, p_date, p_amount, p_method, v_until);
  insert into finance (kind, date, descr, cat, value)
  values ('ganho', p_date, 'Mensalidade · ' || v_sub.name, 'Mensalidade (' || p_method || ')', p_amount);
  return v_until;
end $$;
grant execute on function register_payment(uuid, text, numeric, date) to authenticated;
