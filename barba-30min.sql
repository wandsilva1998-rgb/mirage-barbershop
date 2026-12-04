-- MIRAGE — Barba passa a ocupar 30 minutos
update services set minutes = 30 where id = 'barba';
select id, name, price, minutes from services order by sort;
