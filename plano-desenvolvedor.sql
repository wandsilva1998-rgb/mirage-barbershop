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
