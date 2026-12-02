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
