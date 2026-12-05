-- =========================================================
-- MIRAGE BARBERSHOP — banco de dados (Supabase)
-- Cole tudo no SQL Editor do Supabase e clique em "Run".
-- =========================================================

-- Serviços (preços editáveis pelo Table Editor do Supabase)
create table if not exists services (
  id text primary key,
  name text not null,
  descr text,
  minutes int not null default 30,
  price numeric(10,2) not null,
  sort int default 0
);
insert into services (id, name, descr, minutes, price, sort) values
  ('corte',       'Corte',         'Máquina e tesoura, acabamento na navalha', 40, 45, 1),
  ('barba',       'Barba',         'Toalha quente, navalha e hidratação',      30, 35, 2),
  ('corte-barba', 'Corte + Barba', 'O combo completo',                         60, 70, 3)
on conflict (id) do nothing;

create table if not exists bookings (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  time text not null,                 -- 'HH:MM'
  service text not null references services(id),
  price numeric(10,2) not null,
  name text not null,
  phone text,
  status text not null default 'agendado'
    check (status in ('agendado','concluido','faltou','cancelado')),
  manual boolean default false,
  created_at timestamptz default now()
);

create table if not exists blocks (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  time text not null,
  unique (date, time)
);

create table if not exists finance (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('custo','ganho')),
  date date not null,
  descr text not null,
  cat text,
  value numeric(10,2) not null check (value > 0),
  created_at timestamptz default now()
);

-- Quem é dono (só usuários desta tabela acessam o painel)
create table if not exists admins (user_id uuid primary key references auth.users(id) on delete cascade);

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where user_id = auth.uid());
$$;

create or replace function tmin(t text) returns int language sql immutable as $$
  select split_part(t, ':', 1)::int * 60 + split_part(t, ':', 2)::int;
$$;

-- ---------- Segurança (RLS) ----------
alter table services enable row level security;
alter table bookings enable row level security;
alter table blocks   enable row level security;
alter table finance  enable row level security;
alter table admins   enable row level security;

drop policy if exists services_read  on services;
drop policy if exists services_admin on services;
drop policy if exists bookings_admin on bookings;
drop policy if exists blocks_admin   on blocks;
drop policy if exists finance_admin  on finance;
drop policy if exists admins_self    on admins;

create policy services_read  on services for select using (true);
create policy services_admin on services for all to authenticated using (is_admin()) with check (is_admin());
create policy bookings_admin on bookings for all to authenticated using (is_admin()) with check (is_admin());
create policy blocks_admin   on blocks   for all to authenticated using (is_admin()) with check (is_admin());
create policy finance_admin  on finance  for all to authenticated using (is_admin()) with check (is_admin());
create policy admins_self    on admins   for select to authenticated using (user_id = auth.uid());

-- ---------- Funções públicas (o cliente NÃO vê nomes nem telefones) ----------
-- Horários ocupados/bloqueados num período
create or replace function get_busy(d_from date, d_to date)
returns table (b_date date, b_time text, minutes int, kind text)
language sql stable security definer set search_path = public as $$
  select b.date, b.time, s.minutes, 'booking'::text
    from bookings b join services s on s.id = b.service
   where b.date between d_from and d_to and b.status <> 'cancelado'
  union all
  select k.date, k.time, null::int, 'block'::text
    from blocks k where k.date between d_from and d_to;
$$;

-- Cria agendamento com checagem de conflito no servidor
create or replace function create_booking(p_date date, p_time text, p_service text, p_name text, p_phone text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_min int; v_price numeric; v_start int; v_end int; v_id uuid;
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

  insert into bookings (date, time, service, price, name, phone)
  values (p_date, p_time, p_service, v_price, left(trim(p_name), 80), left(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 13))
  returning id into v_id;
  return v_id;
end $$;

grant usage on schema public to anon, authenticated;
grant select on services to anon, authenticated;
grant select, insert, update, delete on bookings, blocks, finance, services to authenticated;
grant select on admins to authenticated;
grant execute on function is_admin() to authenticated;
grant execute on function tmin(text) to anon, authenticated;
grant execute on function get_busy(date, date) to anon, authenticated;
grant execute on function create_booking(date, text, text, text, text) to anon, authenticated;

-- Atualização em tempo real no painel do barbeiro
do $$ begin
  alter publication supabase_realtime add table bookings;
exception when others then null; end $$;

-- =========================================================
-- ÚLTIMO PASSO (rode DEPOIS de criar o usuário do dono em
-- Authentication > Users). Troque o e-mail abaixo:
-- insert into admins (user_id) select id from auth.users where email = 'EMAIL_DO_DONO@exemplo.com';
-- =========================================================
-- =========================================================
-- MIRAGE — LISTA DE ESPERA
-- Rode UMA vez no SQL Editor do Supabase (New query → colar → Run).
-- Regra: se o cliente de um horário for CANCELADO (ou excluído),
-- o 1º da fila daquele horário recebe a vaga AUTOMATICAMENTE.
-- =========================================================

alter table bookings add column if not exists from_waitlist boolean default false;

create table if not exists waitlist (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  time text not null,
  service text not null references services(id),
  name text not null,
  phone text not null,
  status text not null default 'aguardando' check (status in ('aguardando','promovido','removido')),
  booking_id uuid references bookings(id) on delete set null,
  created_at timestamptz default now()
);

alter table waitlist enable row level security;
drop policy if exists waitlist_admin on waitlist;
create policy waitlist_admin on waitlist for all to authenticated using (is_admin()) with check (is_admin());
grant select, insert, update, delete on waitlist to authenticated;

-- Horários ocupados agora informam quantas pessoas estão na fila
drop function if exists get_busy(date, date);
create function get_busy(d_from date, d_to date)
returns table (b_date date, b_time text, minutes int, kind text, waiting int)
language sql stable security definer set search_path = public as $$
  select b.date, b.time, s.minutes, 'booking'::text,
         (select count(*)::int from waitlist w where w.date = b.date and w.time = b.time and w.status = 'aguardando')
    from bookings b join services s on s.id = b.service
   where b.date between d_from and d_to and b.status <> 'cancelado'
  union all
  select k.date, k.time, null::int, 'block'::text, 0
    from blocks k where k.date between d_from and d_to;
$$;
grant execute on function get_busy(date, date) to anon, authenticated;

-- Cliente entra na fila (devolve a posição)
create or replace function join_waitlist(p_date date, p_time text, p_service text, p_name text, p_phone text)
returns int
language plpgsql security definer set search_path = public as $$
declare v_phone text := regexp_replace(coalesce(p_phone,''), '\D', '', 'g'); v_pos int;
begin
  if p_date < (now() at time zone 'America/Sao_Paulo')::date then raise exception 'DATA_INVALIDA'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'NOME_INVALIDO'; end if;
  if length(v_phone) < 10 then raise exception 'TELEFONE_INVALIDO'; end if;
  if not exists (select 1 from services where id = p_service) then raise exception 'SERVICO_INVALIDO'; end if;
  if not exists (select 1 from bookings where date = p_date and time = p_time and status <> 'cancelado')
    then raise exception 'HORARIO_LIVRE'; end if;
  if exists (select 1 from waitlist where date = p_date and time = p_time and phone = v_phone and status = 'aguardando')
    then raise exception 'JA_NA_FILA'; end if;
  if (select count(*) from waitlist where date = p_date and time = p_time and status = 'aguardando') >= 5
    then raise exception 'FILA_CHEIA'; end if;

  insert into waitlist (date, time, service, name, phone)
  values (p_date, p_time, p_service, left(trim(p_name), 80), left(v_phone, 13));
  select count(*) into v_pos from waitlist where date = p_date and time = p_time and status = 'aguardando';
  return v_pos;
end $$;
grant execute on function join_waitlist(date, text, text, text, text) to anon, authenticated;

-- Passa a vaga para o 1º da fila que couber no horário
create or replace function promote_waitlist(p_date date, p_time text) returns void
language plpgsql security definer set search_path = public as $$
declare w record; v_min int; v_price numeric; v_start int; v_end int; v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext(p_date::text));
  for w in select * from waitlist where date = p_date and time = p_time and status = 'aguardando' order by created_at loop
    select minutes, price into v_min, v_price from services where id = w.service;
    v_start := tmin(w.time); v_end := v_start + v_min;
    if not exists (select 1 from bookings b join services s on s.id = b.service
                   where b.date = w.date and b.status <> 'cancelado'
                     and v_start < tmin(b.time) + s.minutes and v_end > tmin(b.time))
       and not exists (select 1 from blocks k where k.date = w.date
                   and tmin(k.time) >= v_start - 29 and tmin(k.time) < v_end)
    then
      insert into bookings (date, time, service, price, name, phone, from_waitlist)
      values (w.date, w.time, w.service, v_price, w.name, w.phone, true) returning id into v_id;
      update waitlist set status = 'promovido', booking_id = v_id where id = w.id;
      return;
    end if;
  end loop;
end $$;

create or replace function trg_booking_freed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.status = 'cancelado' and old.status <> 'cancelado' then
    perform promote_waitlist(old.date, old.time);
  elsif tg_op = 'DELETE' and old.status <> 'cancelado' then
    perform promote_waitlist(old.date, old.time);
  end if;
  return null;
end $$;

drop trigger if exists booking_freed on bookings;
create trigger booking_freed after update or delete on bookings
for each row execute function trg_booking_freed();

do $$ begin
  alter publication supabase_realtime add table waitlist;
exception when others then null; end $$;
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
-- =========================================================
-- MIRAGE — PLANO "DESENVOLVEDOR" (cortesia)
-- Rode UMA vez no SQL Editor do Supabase (depois do mensalistas.sql).
-- O corte é gratuito para o cliente, mas é registrado com o valor
-- normal. Ao concluir o atendimento, o mesmo valor entra como CUSTO
-- "Cortesia" no Financeiro (entrada e saída ficam visíveis).
-- =========================================================

alter table plans    add column if not exists courtesy boolean not null default false;
alter table bookings add column if not exists courtesy boolean not null default false;
alter table finance  add column if not exists booking_id uuid references bookings(id) on delete cascade;

insert into plans (id, name, price, includes, max_open, grace_days, courtesy)
values ('desenvolvedor', 'Desenvolvedor', 0, '{corte}', 1, 0, true)
on conflict (id) do update set courtesy = true, price = 0;

-- Desenvolvedor: todos os serviços cadastrados
update plans set includes = (select array_agg(id order by sort) from services) where id = 'desenvolvedor';

-- Situação do plano (cortesia nunca vence)
drop function if exists check_plan(text);
create function check_plan(p_phone text)
returns table (plan_name text, includes text[], situacao text, max_open int, abertos int)
language sql stable security definer set search_path = public as $$
  select p.name, p.includes,
         case when p.courtesy then 'cortesia'
              when not exists (select 1 from sub_payments x where x.subscriber_id = s.id) then 'pendente'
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

-- Agendamento: mensalista pago = R$ 0; cortesia = valor normal marcado como cortesia
create or replace function create_booking(p_date date, p_time text, p_service text, p_name text, p_phone text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_min int; v_price numeric; v_start int; v_end int; v_id uuid;
  v_phone text := left(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 13);
  v_sub record; v_open int; v_plan boolean := false; v_courtesy boolean := false;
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

  select s.id, p.includes, p.max_open, p.courtesy,
         (p.courtesy or (s.paid_until + p.grace_days >= p_date
          and exists (select 1 from sub_payments x where x.subscriber_id = s.id))) as coberto
    into v_sub
    from subscribers s join plans p on p.id = s.plan_id
   where s.phone = v_phone and s.status = 'ativo';
  if v_sub.id is not null and p_service = any(v_sub.includes) and v_sub.coberto then
    select count(*) into v_open from bookings
     where subscriber_id = v_sub.id and status = 'agendado'
       and date >= (now() at time zone 'America/Sao_Paulo')::date;
    if v_open >= v_sub.max_open then raise exception 'PLANO_LIMITE'; end if;
    v_plan := true;
    if v_sub.courtesy then v_courtesy := true; else v_price := 0; end if;
  end if;

  insert into bookings (date, time, service, price, name, phone, plan, subscriber_id, courtesy)
  values (p_date, p_time, p_service, v_price, left(trim(p_name), 80), v_phone, v_plan,
          case when v_plan then v_sub.id end, v_courtesy)
  returning id into v_id;
  return v_id;
end $$;
grant execute on function create_booking(date, text, text, text, text) to anon, authenticated;

-- Ao concluir uma cortesia: lança o custo. Se desfizer/cancelar: remove o custo.
create or replace function trg_courtesy_cost() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_plan text;
begin
  if new.courtesy then
    if new.status = 'concluido' and old.status <> 'concluido' then
      select p.name into v_plan from subscribers s join plans p on p.id = s.plan_id where s.id = new.subscriber_id;
      insert into finance (kind, date, descr, cat, value, booking_id)
      values ('custo', new.date, 'Cortesia · ' || new.name,
              'Cortesia (' || coalesce(v_plan, 'plano') || ')', new.price, new.id);
    elsif old.status = 'concluido' and new.status <> 'concluido' then
      delete from finance where booking_id = new.id;
    end if;
  end if;
  return null;
end $$;

drop trigger if exists booking_courtesy on bookings;
create trigger booking_courtesy after update of status on bookings
for each row execute function trg_courtesy_cost();
-- =========================================================
-- MIRAGE — ATENDER AGORA / ENCAIXE + ORIGEM DOS ATENDIMENTOS
-- Rode UMA vez no SQL Editor do Supabase,
-- DEPOIS de mensalistas.sql e plano-desenvolvedor.sql.
-- =========================================================

alter table bookings add column if not exists origin text not null default 'online';
alter table bookings drop constraint if exists bookings_origin_check;
alter table bookings add constraint bookings_origin_check check (origin in ('online','balcao','manual'));
alter table bookings add column if not exists pay_method text;
alter table bookings drop constraint if exists bookings_pay_method_check;
alter table bookings add constraint bookings_pay_method_check check (pay_method is null or pay_method in ('pix','dinheiro','cartao'));

-- Encaixes antigos feitos pelo painel
update bookings set origin = 'manual' where manual and origin = 'online';

-- Registro feito pelo barbeiro (balcão ou encaixe), reconhecendo plano e cortesia
create or replace function admin_booking(p_date date, p_time text, p_service text, p_name text, p_phone text,
                                         p_origin text, p_done boolean, p_method text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_price numeric; v_id uuid; v_sub record; v_plan boolean := false; v_court boolean := false;
  v_phone text := left(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 13);
begin
  if not is_admin() then raise exception 'SEM_PERMISSAO'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'NOME_INVALIDO'; end if;
  if p_time !~ '^\d{2}:\d{2}$' then raise exception 'HORA_INVALIDA'; end if;
  if p_origin not in ('balcao','manual') then raise exception 'ORIGEM_INVALIDA'; end if;
  select price into v_price from services where id = p_service;
  if v_price is null then raise exception 'SERVICO_INVALIDO'; end if;

  if length(v_phone) >= 10 then
    select s.id, p.includes, p.courtesy,
           (p.courtesy or (s.paid_until + p.grace_days >= p_date
            and exists (select 1 from sub_payments x where x.subscriber_id = s.id))) as coberto
      into v_sub
      from subscribers s join plans p on p.id = s.plan_id
     where s.phone = v_phone and s.status = 'ativo';
    if v_sub.id is not null and p_service = any(v_sub.includes) and v_sub.coberto then
      v_plan := true;
      if v_sub.courtesy then v_court := true; else v_price := 0; end if;
    end if;
  end if;

  insert into bookings (date, time, service, price, name, phone, plan, subscriber_id, courtesy, manual, origin)
  values (p_date, p_time, p_service, v_price, left(trim(p_name), 80), nullif(v_phone, ''),
          v_plan, case when v_plan then v_sub.id end, v_court, true, p_origin)
  returning id into v_id;

  -- "Já atendido": conclui na hora (dispara o custo da cortesia, se houver)
  if p_done then
    update bookings set status = 'concluido',
           pay_method = case when v_price > 0 and not v_court then nullif(p_method, '') end
     where id = v_id;
  end if;
  return v_id;
end $$;
grant execute on function admin_booking(date, text, text, text, text, text, boolean, text) to authenticated;
-- =========================================================
-- MIRAGE — MUDAR HORÁRIO (reagendar pelo painel)
-- Rode UMA vez no SQL Editor do Supabase.
-- Troca dia/horário de um agendamento, checa conflito e,
-- se o horário antigo tinha lista de espera, passa a vaga ao 1º da fila.
-- =========================================================

create or replace function reschedule_booking(p_id uuid, p_date date, p_time text)
returns void
language plpgsql security definer set search_path = public as $$
declare b record; v_min int; v_start int; v_end int;
begin
  if not is_admin() then raise exception 'SEM_PERMISSAO'; end if;
  if p_time !~ '^\d{2}:\d{2}$' then raise exception 'HORA_INVALIDA'; end if;
  select * into b from bookings where id = p_id;
  if b.id is null then raise exception 'AGENDAMENTO_INVALIDO'; end if;
  if b.status <> 'agendado' then raise exception 'SO_AGENDADOS'; end if;
  if b.date = p_date and b.time = p_time then return; end if;

  select minutes into v_min from services where id = b.service;
  v_start := tmin(p_time); v_end := v_start + v_min;

  perform pg_advisory_xact_lock(hashtext(p_date::text));
  if exists (select 1 from bookings x join services s on s.id = x.service
             where x.date = p_date and x.status <> 'cancelado' and x.id <> p_id
               and v_start < tmin(x.time) + s.minutes and v_end > tmin(x.time))
     or exists (select 1 from blocks k where k.date = p_date
               and tmin(k.time) >= v_start - 29 and tmin(k.time) < v_end)
  then raise exception 'HORARIO_OCUPADO'; end if;

  update bookings set date = p_date, time = p_time where id = p_id;

  -- a fila do horário antigo agora segue este agendamento? não: ela fica
  -- no horário antigo, que ficou livre → o 1º da fila assume.
  perform promote_waitlist(b.date, b.time);
end $$;
grant execute on function reschedule_booking(uuid, date, text) to authenticated;
-- =========================================================
-- MIRAGE — VALORES DE 02/12 + PLANOS COM COTA MENSAL
-- Rode UMA vez no SQL Editor do Supabase (depois dos anteriores).
-- =========================================================

-- 1) Serviços e preços ----------------------------------------------------
-- "uses" diz quanto cada serviço consome da cota de um plano.
alter table services add column if not exists uses jsonb not null default '{}';

insert into services (id, name, descr, minutes, price, sort, uses) values
  ('corte',       'Cabelo',          'Máquina e tesoura, acabamento na navalha', 40, 40, 1, '{"corte":1}'),
  ('barba',       'Barba',           'Toalha quente, navalha e hidratação',      30, 25, 2, '{"barba":1}'),
  ('corte-barba', 'Cabelo e barba',  'O combo completo',                         60, 60, 3, '{"corte":1,"barba":1}'),
  ('pezinho',     'Pezinho',         'Acabamento do contorno do cabelo',         15, 15, 4, '{"pezinho":1}'),
  ('sobrancelha', 'Sobrancelha',     'Limpeza e alinhamento na navalha',         15, 10, 5, '{"sobrancelha":1}')
on conflict (id) do update set
  name = excluded.name, price = excluded.price, sort = excluded.sort, uses = excluded.uses,
  minutes = case when services.id in ('pezinho','sobrancelha') then excluded.minutes else services.minutes end;

-- 2) Planos com cota --------------------------------------------------------
-- quota = quantos de cada item por ciclo de 1 mês (null = ilimitado)
alter table plans add column if not exists quota jsonb;

update plans set name = 'Mensal 4 cortes', price = 120, includes = '{corte}',
                 quota = '{"corte":4}', courtesy = false
 where id = 'mensal-corte';

insert into plans (id, name, price, includes, quota, max_open, grace_days, courtesy)
values ('mensal-corte-barba', 'Mensal 4 cortes + 4 barbas', 180,
        '{corte,barba,corte-barba}', '{"corte":4,"barba":4}', 1, 5, false)
on conflict (id) do update set name = excluded.name, price = excluded.price,
  includes = excluded.includes, quota = excluded.quota;

-- Desenvolvedor: cortesia em todos os serviços, sem cota
update plans set includes = (select array_agg(id order by sort) from services), quota = null
 where id = 'desenvolvedor';

-- 3) Uso da cota no ciclo atual (do último pagamento até o vencimento) -------
create or replace function plan_used(p_sub uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (
    select e.key as k, sum(e.value::int) as n
      from subscribers s
      join plans p on p.id = s.plan_id
      join bookings b on b.subscriber_id = s.id and b.plan and b.status in ('agendado','concluido')
      join services sv on sv.id = b.service
      cross join lateral jsonb_each_text(sv.uses) e
     where s.id = p_sub
       and b.date between (s.paid_until - interval '1 month')::date and s.paid_until + p.grace_days
     group by e.key) t;
$$;

-- O plano cobre este serviço nesta data? (inclui, está pago e tem cota)
create or replace function plan_cover(p_sub uuid, p_service text, p_date date)
returns boolean
language plpgsql stable security definer set search_path = public as $$
declare s record; u jsonb; used jsonb; k text;
begin
  select sb.*, p.includes, p.courtesy, p.grace_days, p.quota into s
    from subscribers sb join plans p on p.id = sb.plan_id where sb.id = p_sub and sb.status = 'ativo';
  if s.id is null or not (p_service = any(s.includes)) then return false; end if;
  if s.courtesy then return true; end if;
  if not (s.paid_until + s.grace_days >= p_date
          and exists (select 1 from sub_payments x where x.subscriber_id = s.id)) then return false; end if;
  if s.quota is null then return true; end if;
  select uses into u from services where id = p_service;
  used := plan_used(p_sub);
  for k in select jsonb_object_keys(u) loop
    if not (s.quota ? k) then return false; end if;
    if coalesce((used->>k)::int, 0) + (u->>k)::int > (s.quota->>k)::int then return false; end if;
  end loop;
  return true;
end $$;

-- 4) Site: situação do plano agora informa a cota e o uso -------------------
drop function if exists check_plan(text);
create function check_plan(p_phone text)
returns table (plan_name text, includes text[], situacao text, max_open int, abertos int, quota jsonb, usado jsonb)
language sql stable security definer set search_path = public as $$
  select p.name, p.includes,
         case when p.courtesy then 'cortesia'
              when not exists (select 1 from sub_payments x where x.subscriber_id = s.id) then 'pendente'
              when s.paid_until >= current_date then 'em_dia'
              when s.paid_until + p.grace_days >= current_date then 'tolerancia'
              else 'vencido' end,
         p.max_open,
         (select count(*)::int from bookings b where b.subscriber_id = s.id and b.status = 'agendado'
            and b.date >= (now() at time zone 'America/Sao_Paulo')::date),
         p.quota, plan_used(s.id)
    from subscribers s join plans p on p.id = s.plan_id
   where s.phone = regexp_replace(coalesce(p_phone,''), '\D', '', 'g') and s.status = 'ativo';
$$;
grant execute on function check_plan(text) to anon, authenticated;

-- 5) Agendamento pelo site respeitando a cota --------------------------------
create or replace function create_booking(p_date date, p_time text, p_service text, p_name text, p_phone text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_min int; v_price numeric; v_start int; v_end int; v_id uuid;
  v_phone text := left(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 13);
  v_sub record; v_open int; v_plan boolean := false; v_courtesy boolean := false;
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

  select s.id, p.max_open, p.courtesy into v_sub
    from subscribers s join plans p on p.id = s.plan_id
   where s.phone = v_phone and s.status = 'ativo';
  if v_sub.id is not null and plan_cover(v_sub.id, p_service, p_date) then
    select count(*) into v_open from bookings
     where subscriber_id = v_sub.id and status = 'agendado'
       and date >= (now() at time zone 'America/Sao_Paulo')::date;
    if v_open >= v_sub.max_open then raise exception 'PLANO_LIMITE'; end if;
    v_plan := true;
    if v_sub.courtesy then v_courtesy := true; else v_price := 0; end if;
  end if;

  insert into bookings (date, time, service, price, name, phone, plan, subscriber_id, courtesy)
  values (p_date, p_time, p_service, v_price, left(trim(p_name), 80), v_phone, v_plan,
          case when v_plan then v_sub.id end, v_courtesy)
  returning id into v_id;
  return v_id;
end $$;
grant execute on function create_booking(date, text, text, text, text) to anon, authenticated;

-- 6) Painel (Atender agora / Encaixe) respeitando a cota ---------------------
create or replace function admin_booking(p_date date, p_time text, p_service text, p_name text, p_phone text,
                                         p_origin text, p_done boolean, p_method text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_price numeric; v_id uuid; v_sub record; v_plan boolean := false; v_court boolean := false;
  v_phone text := left(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 13);
begin
  if not is_admin() then raise exception 'SEM_PERMISSAO'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'NOME_INVALIDO'; end if;
  if p_time !~ '^\d{2}:\d{2}$' then raise exception 'HORA_INVALIDA'; end if;
  if p_origin not in ('balcao','manual') then raise exception 'ORIGEM_INVALIDA'; end if;
  select price into v_price from services where id = p_service;
  if v_price is null then raise exception 'SERVICO_INVALIDO'; end if;

  if length(v_phone) >= 10 then
    select s.id, p.courtesy into v_sub
      from subscribers s join plans p on p.id = s.plan_id
     where s.phone = v_phone and s.status = 'ativo';
    if v_sub.id is not null and plan_cover(v_sub.id, p_service, p_date) then
      v_plan := true;
      if v_sub.courtesy then v_court := true; else v_price := 0; end if;
    end if;
  end if;

  insert into bookings (date, time, service, price, name, phone, plan, subscriber_id, courtesy, manual, origin)
  values (p_date, p_time, p_service, v_price, left(trim(p_name), 80), nullif(v_phone, ''),
          v_plan, case when v_plan then v_sub.id end, v_court, true, p_origin)
  returning id into v_id;

  if p_done then
    update bookings set status = 'concluido',
           pay_method = case when v_price > 0 and not v_court then nullif(p_method, '') end
     where id = v_id;
  end if;
  return v_id;
end $$;
grant execute on function admin_booking(date, text, text, text, text, text, boolean, text) to authenticated;
-- =========================================================
-- MIRAGE — DURAÇÕES REAIS + ADICIONAIS (pezinho e sobrancelha)
-- Rode UMA vez no SQL Editor do Supabase (depois do valores-02-12.sql).
-- Pezinho e sobrancelha são feitos junto com o cabelo: não ocupam
-- horário próprio e só podem ser adicionados a um serviço de cabelo.
-- =========================================================

alter table services add column if not exists addon boolean not null default false;
alter table bookings add column if not exists extras text[] not null default '{}';

update services set minutes = 60 where id = 'corte';
update services set minutes = 40 where id = 'barba';
update services set minutes = 60 where id = 'corte-barba';
update services set minutes = 0, addon = true where id in ('pezinho','sobrancelha');

-- serviços que aceitam adicionais (os que incluem cabelo)
create or replace function addon_hosts() returns text[] language sql immutable as $$
  select array['corte','corte-barba']::text[];
$$;

-- novas versões (com adicionais) substituem as anteriores
drop function if exists create_booking(date, text, text, text, text);
drop function if exists admin_booking(date, text, text, text, text, text, boolean, text);

create function create_booking(p_date date, p_time text, p_service text, p_name text, p_phone text, p_extras text[] default '{}')
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_min int; v_price numeric; v_start int; v_end int; v_id uuid;
  v_phone text := left(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 13);
  v_sub record; v_open int; v_plan boolean := false; v_courtesy boolean := false;
  v_extras text[]; v_extra_price numeric := 0;
begin
  if p_date < (now() at time zone 'America/Sao_Paulo')::date then raise exception 'DATA_INVALIDA'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'NOME_INVALIDO'; end if;
  if p_time !~ '^\d{2}:\d{2}$' then raise exception 'HORA_INVALIDA'; end if;
  select minutes, price into v_min, v_price from services where id = p_service and not addon;
  if v_min is null then raise exception 'SERVICO_INVALIDO'; end if;
  select coalesce(array_agg(id order by sort), '{}'), coalesce(sum(price), 0) into v_extras, v_extra_price
    from services where addon and id = any(coalesce(p_extras, '{}'));
  if array_length(v_extras, 1) > 0 and not (p_service = any(addon_hosts())) then raise exception 'ADICIONAL_SO_COM_CABELO'; end if;

  perform pg_advisory_xact_lock(hashtext(p_date::text));
  v_start := tmin(p_time); v_end := v_start + v_min;
  if exists (select 1 from bookings b join services s on s.id = b.service
             where b.date = p_date and b.status <> 'cancelado'
               and v_start < tmin(b.time) + s.minutes and v_end > tmin(b.time))
     or exists (select 1 from blocks k where k.date = p_date
               and tmin(k.time) >= v_start - 29 and tmin(k.time) < v_end)
  then raise exception 'HORARIO_OCUPADO'; end if;

  select s.id, p.max_open, p.courtesy into v_sub
    from subscribers s join plans p on p.id = s.plan_id
   where s.phone = v_phone and s.status = 'ativo';
  if v_sub.id is not null and plan_cover(v_sub.id, p_service, p_date) then
    select count(*) into v_open from bookings
     where subscriber_id = v_sub.id and status = 'agendado'
       and date >= (now() at time zone 'America/Sao_Paulo')::date;
    if v_open >= v_sub.max_open then raise exception 'PLANO_LIMITE'; end if;
    v_plan := true;
    if v_sub.courtesy then v_courtesy := true; else v_price := 0; end if;
  end if;
  v_price := v_price + v_extra_price;  -- adicionais são cobrados (na cortesia, entram no valor da cortesia)

  insert into bookings (date, time, service, price, name, phone, plan, subscriber_id, courtesy, extras)
  values (p_date, p_time, p_service, v_price, left(trim(p_name), 80), v_phone, v_plan,
          case when v_plan then v_sub.id end, v_courtesy, v_extras)
  returning id into v_id;
  return v_id;
end $$;
grant execute on function create_booking(date, text, text, text, text, text[]) to anon, authenticated;

create function admin_booking(p_date date, p_time text, p_service text, p_name text, p_phone text,
                              p_origin text, p_done boolean, p_method text, p_extras text[] default '{}')
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_price numeric; v_id uuid; v_sub record; v_plan boolean := false; v_court boolean := false;
  v_phone text := left(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 13);
  v_extras text[]; v_extra_price numeric := 0;
begin
  select null::uuid as id, false as courtesy into v_sub;  -- começa vazio (cliente sem WhatsApp)
  if not is_admin() then raise exception 'SEM_PERMISSAO'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'NOME_INVALIDO'; end if;
  if p_time !~ '^\d{2}:\d{2}$' then raise exception 'HORA_INVALIDA'; end if;
  if p_origin not in ('balcao','manual') then raise exception 'ORIGEM_INVALIDA'; end if;
  select price into v_price from services where id = p_service and not addon;
  if v_price is null then raise exception 'SERVICO_INVALIDO'; end if;
  select coalesce(array_agg(id order by sort), '{}'), coalesce(sum(price), 0) into v_extras, v_extra_price
    from services where addon and id = any(coalesce(p_extras, '{}'));
  if array_length(v_extras, 1) > 0 and not (p_service = any(addon_hosts())) then raise exception 'ADICIONAL_SO_COM_CABELO'; end if;

  if length(v_phone) >= 10 then
    select s.id, p.courtesy into v_sub
      from subscribers s join plans p on p.id = s.plan_id
     where s.phone = v_phone and s.status = 'ativo';
    if v_sub.id is not null and plan_cover(v_sub.id, p_service, p_date) then
      v_plan := true;
      if v_sub.courtesy then v_court := true; else v_price := 0; end if;
    end if;
  end if;
  v_price := v_price + v_extra_price;

  insert into bookings (date, time, service, price, name, phone, plan, subscriber_id, courtesy, manual, origin, extras)
  values (p_date, p_time, p_service, v_price, left(trim(p_name), 80), nullif(v_phone, ''),
          v_plan, case when v_plan then v_sub.id end, v_court, true, p_origin, v_extras)
  returning id into v_id;

  if p_done then
    update bookings set status = 'concluido',
           pay_method = case when v_price > 0 and not v_court then nullif(p_method, '') end
     where id = v_id;
  end if;
  return v_id;
end $$;
grant execute on function admin_booking(date, text, text, text, text, text, boolean, text, text[]) to authenticated;
-- MIRAGE — marca quando a barbearia enviou a confirmação pelo WhatsApp
alter table bookings add column if not exists confirm_sent timestamptz;
-- MIRAGE — lembrete da véspera (marca quando foi enviado)
alter table bookings add column if not exists reminder_sent timestamptz;
-- =========================================================
-- MIRAGE — CLIENTE DESMARCA OU REMARCA PELO LINK
-- Rode UMA vez no SQL Editor do Supabase (pode rodar de novo sem problema).
-- Cada agendamento ganha um código secreto (token). O cliente recebe o link
-- meu-horario.html#<token> e pode desmarcar/remarcar até 2 horas antes.
-- =========================================================

-- 1) Código secreto em cada agendamento -------------------
alter table bookings add column if not exists reminder_sent timestamptz;
alter table bookings add column if not exists token uuid not null default gen_random_uuid();
create unique index if not exists bookings_token_idx on bookings(token);

-- 2) create_booking passa a devolver o token (mesma regra de antes) ----
create or replace function create_booking(p_date date, p_time text, p_service text, p_name text, p_phone text, p_extras text[] default '{}')
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_min int; v_price numeric; v_start int; v_end int; v_token uuid;
  v_phone text := left(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 13);
  v_sub record; v_open int; v_plan boolean := false; v_courtesy boolean := false;
  v_extras text[]; v_extra_price numeric := 0;
begin
  if p_date < (now() at time zone 'America/Sao_Paulo')::date then raise exception 'DATA_INVALIDA'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'NOME_INVALIDO'; end if;
  if p_time !~ '^\d{2}:\d{2}$' then raise exception 'HORA_INVALIDA'; end if;
  select minutes, price into v_min, v_price from services where id = p_service and not addon;
  if v_min is null then raise exception 'SERVICO_INVALIDO'; end if;
  select coalesce(array_agg(id order by sort), '{}'), coalesce(sum(price), 0) into v_extras, v_extra_price
    from services where addon and id = any(coalesce(p_extras, '{}'));
  if array_length(v_extras, 1) > 0 and not (p_service = any(addon_hosts())) then raise exception 'ADICIONAL_SO_COM_CABELO'; end if;

  perform pg_advisory_xact_lock(hashtext(p_date::text));
  v_start := tmin(p_time); v_end := v_start + v_min;
  if exists (select 1 from bookings b join services s on s.id = b.service
             where b.date = p_date and b.status <> 'cancelado'
               and v_start < tmin(b.time) + s.minutes and v_end > tmin(b.time))
     or exists (select 1 from blocks k where k.date = p_date
               and tmin(k.time) >= v_start - 29 and tmin(k.time) < v_end)
  then raise exception 'HORARIO_OCUPADO'; end if;

  select null::uuid as id, 0 as max_open, false as courtesy into v_sub;
  select s.id, p.max_open, p.courtesy into v_sub
    from subscribers s join plans p on p.id = s.plan_id
   where s.phone = v_phone and s.status = 'ativo';
  if v_sub.id is not null and plan_cover(v_sub.id, p_service, p_date) then
    select count(*) into v_open from bookings
     where subscriber_id = v_sub.id and status = 'agendado'
       and date >= (now() at time zone 'America/Sao_Paulo')::date;
    if v_open >= v_sub.max_open then raise exception 'PLANO_LIMITE'; end if;
    v_plan := true;
    if v_sub.courtesy then v_courtesy := true; else v_price := 0; end if;
  end if;
  v_price := v_price + v_extra_price;

  insert into bookings (date, time, service, price, name, phone, plan, subscriber_id, courtesy, extras)
  values (p_date, p_time, p_service, v_price, left(trim(p_name), 80), v_phone, v_plan,
          case when v_plan then v_sub.id end, v_courtesy, v_extras)
  returning token into v_token;
  return v_token;
end $$;
grant execute on function create_booking(date, text, text, text, text, text[]) to anon, authenticated;

-- 3) Faltam quantos minutos para o horário? (fuso de Curitiba) ----
create or replace function mins_until(p_date date, p_time text) returns numeric
language sql stable set search_path = public as $$
  select extract(epoch from ((p_date + p_time::time) at time zone 'America/Sao_Paulo') - now()) / 60
$$;

-- 4) Ver o próprio horário ---------------------------------
drop function if exists get_my_booking(uuid);
create function get_my_booking(p_token uuid)
returns table (date date, "time" text, service text, extras text[], name text, status text, price numeric)
language sql stable security definer set search_path = public as $$
  select b.date, b.time, b.service, coalesce(b.extras, '{}'), b.name, b.status, b.price
    from bookings b where b.token = p_token
$$;
grant execute on function get_my_booking(uuid) to anon, authenticated;

-- 5) Desmarcar (até 2h antes) ------------------------------
create or replace function cancel_my_booking(p_token uuid) returns void
language plpgsql security definer set search_path = public as $$
declare b record;
begin
  select * into b from bookings where token = p_token;
  if b.id is null then raise exception 'LINK_INVALIDO'; end if;
  if b.status <> 'agendado' then raise exception 'SO_AGENDADOS'; end if;
  if mins_until(b.date, b.time) < 120 then raise exception 'PRAZO_ENCERRADO'; end if;
  update bookings set status = 'cancelado' where id = b.id;  -- a lista de espera é promovida pelo gatilho
end $$;
grant execute on function cancel_my_booking(uuid) to anon, authenticated;

-- 6) Remarcar (até 2h antes do horário atual) --------------
create or replace function reschedule_my_booking(p_token uuid, p_date date, p_time text) returns void
language plpgsql security definer set search_path = public as $$
declare b record; v_min int; v_start int; v_end int;
begin
  if p_time !~ '^\d{2}:\d{2}$' then raise exception 'HORA_INVALIDA'; end if;
  select * into b from bookings where token = p_token;
  if b.id is null then raise exception 'LINK_INVALIDO'; end if;
  if b.status <> 'agendado' then raise exception 'SO_AGENDADOS'; end if;
  if mins_until(b.date, b.time) < 120 then raise exception 'PRAZO_ENCERRADO'; end if;
  if mins_until(p_date, p_time) <= 0 then raise exception 'DATA_INVALIDA'; end if;
  if b.date = p_date and b.time = p_time then return; end if;

  select minutes into v_min from services where id = b.service;
  v_start := tmin(p_time); v_end := v_start + v_min;
  perform pg_advisory_xact_lock(hashtext(p_date::text));
  if exists (select 1 from bookings x join services s on s.id = x.service
             where x.date = p_date and x.status <> 'cancelado' and x.id <> b.id
               and v_start < tmin(x.time) + s.minutes and v_end > tmin(x.time))
     or exists (select 1 from blocks k where k.date = p_date
               and tmin(k.time) >= v_start - 29 and tmin(k.time) < v_end)
  then raise exception 'HORARIO_OCUPADO'; end if;

  update bookings set date = p_date, time = p_time, reminder_sent = null where id = b.id;
  perform promote_waitlist(b.date, b.time);  -- horário antigo liberado: 1º da fila assume
end $$;
grant execute on function reschedule_my_booking(uuid, date, text) to anon, authenticated;
-- =========================================================
-- MIRAGE — MUDAR SERVIÇO (pelo painel do barbeiro)
-- Rode UMA vez no SQL Editor do Supabase (pode rodar de novo sem problema).
-- Troca o serviço/adicionais de um agendamento, confere se a nova duração
-- cabe na agenda e recalcula o valor (inclusive plano e cortesia).
-- =========================================================

create or replace function change_service(p_id uuid, p_service text, p_extras text[] default '{}')
returns void
language plpgsql security definer set search_path = public as $$
declare
  b record; v_min int; v_price numeric; v_start int; v_end int;
  v_extras text[]; v_extra_price numeric := 0;
  v_sub record; v_plan boolean := false; v_court boolean := false;
begin
  if not is_admin() then raise exception 'SEM_PERMISSAO'; end if;
  select * into b from bookings where id = p_id;
  if b.id is null then raise exception 'AGENDAMENTO_INVALIDO'; end if;
  if b.status <> 'agendado' then raise exception 'SO_AGENDADOS'; end if;

  select minutes, price into v_min, v_price from services where id = p_service and not addon;
  if v_min is null then raise exception 'SERVICO_INVALIDO'; end if;
  select coalesce(array_agg(id order by sort), '{}'), coalesce(sum(price), 0) into v_extras, v_extra_price
    from services where addon and id = any(coalesce(p_extras, '{}'));
  if array_length(v_extras, 1) > 0 and not (p_service = any(addon_hosts())) then raise exception 'ADICIONAL_SO_COM_CABELO'; end if;

  -- a nova duração cabe sem bater no próximo cliente/bloqueio?
  perform pg_advisory_xact_lock(hashtext(b.date::text));
  v_start := tmin(b.time); v_end := v_start + v_min;
  if exists (select 1 from bookings x join services s on s.id = x.service
             where x.date = b.date and x.status <> 'cancelado' and x.id <> b.id
               and v_start < tmin(x.time) + s.minutes and v_end > tmin(x.time))
     or exists (select 1 from blocks k where k.date = b.date
               and tmin(k.time) > v_start and tmin(k.time) < v_end)
  then raise exception 'HORARIO_OCUPADO'; end if;

  -- tira este agendamento da cota antes de recalcular o plano
  update bookings set plan = false, subscriber_id = null where id = b.id;

  select null::uuid as id, false as courtesy into v_sub;
  if length(coalesce(b.phone, '')) >= 10 then
    select s.id, p.courtesy into v_sub
      from subscribers s join plans p on p.id = s.plan_id
     where s.phone = b.phone and s.status = 'ativo';
    if v_sub.id is not null and plan_cover(v_sub.id, p_service, b.date) then
      v_plan := true;
      if v_sub.courtesy then v_court := true; else v_price := 0; end if;
    end if;
  end if;
  v_price := v_price + v_extra_price;

  update bookings set service = p_service, extras = v_extras, price = v_price,
         plan = v_plan, subscriber_id = case when v_plan then v_sub.id end, courtesy = v_court
   where id = b.id;
end $$;
grant execute on function change_service(uuid, text, text[]) to authenticated;
