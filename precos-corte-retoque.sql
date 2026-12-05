-- MIRAGE — Cabelo e Retoque: R$ 40,00
update services set price = 40 where id in ('corte','corte-rapido');
select id, name, price, minutes from services order by sort;
