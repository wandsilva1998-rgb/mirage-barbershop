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
