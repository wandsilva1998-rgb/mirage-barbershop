-- MIRAGE — marca quando a barbearia enviou a confirmação pelo WhatsApp
alter table bookings add column if not exists confirm_sent timestamptz;
