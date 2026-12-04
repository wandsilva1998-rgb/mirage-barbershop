-- =========================================================
-- MIRAGE — ATUALIZAÇÃO 02/12 (valores + planos com cota + durações + adicionais)
-- Pode rodar quantas vezes precisar: não duplica nada.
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



alter table services add column if not exists addon boolean not null default false;
alter table bookings add column if not exists extras text[] not null default '{}';

update services set minutes = 60 where id = 'corte';
update services set minutes = 60 where id = 'barba';
update services set minutes = 60 where id = 'corte-barba';
update services set minutes = 0, addon = true where id in ('pezinho','sobrancelha');

-- serviços que aceitam adicionais (os que incluem cabelo)
create or replace function addon_hosts() returns text[] language sql immutable as $$
  select array['corte','corte-barba']::text[];
$$;

-- novas versões (com adicionais) substituem as anteriores
-- remove versões antigas (sem adicionais) para não haver duplicidade
drop function if exists create_booking(date, text, text, text, text);
drop function if exists admin_booking(date, text, text, text, text, text, boolean, text);

create or replace function create_booking(p_date date, p_time text, p_service text, p_name text, p_phone text, p_extras text[] default '{}')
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

create or replace function admin_booking(p_date date, p_time text, p_service text, p_name text, p_phone text,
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

-- Conferência:
select id, name, price, minutes, addon from services order by sort;
