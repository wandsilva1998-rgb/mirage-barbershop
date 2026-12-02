-- MIRAGE — cada agendamento ocupa 1 hora
update services set minutes = 60 where id in ('corte','barba','corte-barba');
select id, name, price, minutes from services order by sort;
