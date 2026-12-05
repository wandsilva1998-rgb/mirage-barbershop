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
