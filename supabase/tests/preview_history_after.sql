-- The histories of preview_history_before.sql: what the report said, and what the migration did.
\set ON_ERROR_STOP on
\set QUIET on

create or replace function pg_temp.expect_eq(actual anyelement, expected anyelement, label text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAIL - % : expected %, got %', label, expected, actual;
  end if;
  raise notice 'ok  - %', label;
end $$;
create or replace function pg_temp.said(p_case text) returns text language sql as $$
  select "Coût" || ' / ' || "Explication" from public.upgrade_preview where "Produit" like p_case || ' %'
$$;

select pg_temp.expect_eq(pg_temp.said('H1'), 'Connu / Prix enregistré', 'report: a complete history in one unit keeps the recorded price');
select pg_temp.expect_eq(pg_temp.said('H2'), 'Inconnu / Historique insuffisant — à vérifier', 'report: no movement: not proven, not called a unit change');
select pg_temp.expect_eq(pg_temp.said('H3'), 'Inconnu / Historique insuffisant — à vérifier', 'report: no first count: not proven');
select pg_temp.expect_eq(pg_temp.said('H4'), 'Inconnu / Historique insuffisant — à vérifier', 'report: two counts in the same unit: not called a unit change');
select pg_temp.expect_eq(pg_temp.said('H5'), 'Inconnu / Unité changée : prix à vérifier', 'report: a unit changed and changed back is a confirmed change');
select pg_temp.expect_eq(pg_temp.said('H6'), 'Inconnu / Unité changée : prix à vérifier', 'report: one count only, but in another unit than today');
select pg_temp.expect_eq(pg_temp.said('H7'), 'Inconnu / Historique insuffisant — à vérifier', 'report: the history does not reach the current quantity');
select pg_temp.expect_eq(pg_temp.said('H8'), 'Inconnu / Historique insuffisant — à vérifier', 'report: a gap in the history');
select pg_temp.expect_eq(pg_temp.said('H9'), 'Inconnu / Historique insuffisant — à vérifier', 'report: a count that is not the first movement');
select pg_temp.expect_eq(pg_temp.said('H10'), 'Inconnu / Prix non renseigné', 'report: without a price, that is the reason given');
select pg_temp.expect_eq(pg_temp.said('H11'), 'Connu / Prix enregistré', 'report: a pause and a new count in the same unit keep the price');
select pg_temp.expect_eq(pg_temp.said('H12'), 'Inconnu / Prix à zéro : à confirmer', 'report: a price of zero is unknown');
select pg_temp.expect_eq(pg_temp.said('H13'), 'Aucun lot / Stock vide : aucun lot', 'report: no lot for an empty stock');
select pg_temp.expect_eq((select bool_and(("Coût proposé du lot (DT)" is not null) = ("Coût" = 'Connu')) from public.upgrade_preview), true, 'report: a cost is proposed only when it is known');

-- The migration, product by product.
select pg_temp.expect_eq((select string_agg(v."Produit" || ' : ' || v."Coût" || ' / ' || coalesce(l.cost_source, 'none'), ', ')
  from public.upgrade_preview v join public.products p on p.name = v."Produit" left join public.stock_lots l on l.product_id = p.id and l.source = 'legacy' and l.replaces_lot_id is null
  where (v."Coût", v."Coût proposé du lot (DT)" * 1000, coalesce(v."Stock restant", 0) * 1000) is distinct from
    (case when l.id is null then 'Aucun lot' when l.total_cost_millimes is null then 'Inconnu' else 'Connu' end, l.total_cost_millimes::numeric, coalesce(l.received_milli, 0)::numeric)),
  null::text, 'migration: every product is classified exactly as in the report');
select pg_temp.expect_eq((select count(*) filter (where l.cost_source is null) || '/' || count(*) from public.stock_lots l join public.products p on p.id = l.product_id where p.name like 'H%'),
  '10/12', 'migration: 12 lots, 10 of them unknown');
select pg_temp.expect_eq((select bool_and(l.movement_id is null and l.seq <= 0 and l.stock_date = public.tunis_date(st.created_at) and l.purchase_date is null) and count(*) = 3
  from public.stock_lots l join public.products p on p.id = l.product_id join public.product_stock st on st.product_id = p.id where p.name like 'H2 %' or p.name like 'H10 %' or p.name like 'H12 %'),
  true, 'migration: stock without any movement gets an unknown lot, dated from its settings');

-- That stock works like any other: sale, cancellation, cost completed later.
set role authenticated;
select set_config('request.jwt.claim.sub', 'd1000000-0000-0000-0000-000000000001', false);
select record_sale(jsonb_build_object('id', 'd6000000-0000-0000-0000-000000000001', 'sold_at', now(), 'items', (select jsonb_build_array(jsonb_build_object(
  'id', gen_random_uuid(), 'product_id', id, 'product_name', name, 'unit_price_millimes', 1000, 'quantity', 4)) from products where name like 'H2 %')));
select pg_temp.expect_eq((select cost_status || ':' || coalesce(cogs_millimes::text, '?') from sale_item_costs where sale_id = 'd6000000-0000-0000-0000-000000000001'), 'unknown:?', 'its sales are recorded with an unknown cost');
select cancel_sale('d6000000-0000-0000-0000-000000000001', null);
select pg_temp.expect_eq((select string_agg(remaining_milli || '@' || coalesce(remaining_cost_millimes::text, '?'), ' ') from stock_lots l join products p on p.id = l.product_id where p.name like 'H2 %'), '10000@?', 'and a cancellation goes back to that lot');
select set_lot_cost(jsonb_build_object('id', gen_random_uuid(), 'lot_id', l.id, 'remaining_milli', 10000, 'unit_cost_millimes', 500)) from stock_lots l join products p on p.id = l.product_id where p.name like 'H2 %';
select pg_temp.expect_eq((select string_agg(remaining_milli || '@' || coalesce(remaining_cost_millimes::text, '?'), ' ' order by seq) from stock_lots l join products p on p.id = l.product_id where p.name like 'H2 %'), '0@? 10000@5000', 'its cost can be completed later');
reset role;
\echo 'PREVIEW HISTORY TESTS PASSED'
