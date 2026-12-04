-- =========================================================
-- MIRAGE — NOVO SERVIÇO "CABELO RÁPIDO" (30 min · R$ 30)
-- Conta como 1 corte nos planos mensais. Pode rodar mais de uma vez.
-- =========================================================
insert into services (id, name, descr, minutes, price, sort, uses, addon) values
  ('corte-rapido', 'Cabelo rápido', 'Pequenos ajustes no cabelo, no degradê ou pequenas correções', 30, 30, 2, '{"corte":1}', false)
on conflict (id) do update set name = excluded.name, descr = excluded.descr, minutes = excluded.minutes,
  price = excluded.price, sort = excluded.sort, uses = excluded.uses, addon = false;

-- nova ordem na lista
update services set sort = 1 where id = 'corte';
update services set sort = 3 where id = 'barba';
update services set sort = 4 where id = 'corte-barba';
update services set sort = 5 where id = 'pezinho';
update services set sort = 6 where id = 'sobrancelha';

-- planos mensais passam a aceitar o cabelo rápido (gasta 1 corte da cota)
update plans set includes = array(select distinct unnest(includes || '{corte-rapido}'::text[]))
 where id in ('mensal-corte', 'mensal-corte-barba');
update plans set includes = (select array_agg(id order by sort) from services) where id = 'desenvolvedor';

-- pezinho e sobrancelha também podem ser adicionados ao cabelo rápido
create or replace function addon_hosts() returns text[] language sql immutable as $$
  select array['corte','corte-rapido','corte-barba']::text[];
$$;

select id, name, price, minutes from services order by sort;
