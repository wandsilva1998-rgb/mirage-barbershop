-- MIRAGE — lembrete da véspera (marca quando foi enviado)
alter table bookings add column if not exists reminder_sent timestamptz;
