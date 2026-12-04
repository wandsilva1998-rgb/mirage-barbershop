-- MIRAGE — Retoque passa a custar R$ 45,00
update services set price = 45 where id = 'corte-rapido';
select id, name, price, minutes from services order by sort;
