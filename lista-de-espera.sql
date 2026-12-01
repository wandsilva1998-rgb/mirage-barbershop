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
