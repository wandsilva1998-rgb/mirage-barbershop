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
