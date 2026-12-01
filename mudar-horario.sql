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
