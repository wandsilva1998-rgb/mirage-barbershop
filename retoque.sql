-- MIRAGE — "Cabelo rápido" passa a se chamar "Retoque" (30 min · R$ 25)
update services set name = 'Retoque', descr = 'Ajuste no degradê e pequenas correções', price = 25, minutes = 30
 where id = 'corte-rapido';
select id, name, price, minutes from services order by sort;
