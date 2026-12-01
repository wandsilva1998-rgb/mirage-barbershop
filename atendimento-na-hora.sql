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
