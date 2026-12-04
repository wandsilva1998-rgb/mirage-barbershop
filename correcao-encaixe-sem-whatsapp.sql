-- =========================================================
-- MIRAGE — CORREÇÃO: encaixe/atender agora SEM WhatsApp
-- (erro: record "v_sub" is not assigned yet). Pode rodar mais de uma vez.
-- =========================================================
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
  select price into v_price from services where id = p_service;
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
