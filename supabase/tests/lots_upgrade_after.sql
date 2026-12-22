-- Phase 15.1 migration on a database that already holds Phase 14 stock and sales.
\set ON_ERROR_STOP on
\set QUIET on

reset role;
create or replace function pg_temp.expect_eq(actual anyelement, expected anyelement, label text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAIL - % : expected %, got %', label, expected, actual;
  end if;
  raise notice 'ok  - %', label;
end $$;
create or replace function pg_temp.lots(p_product text) returns text language sql as $$
  select string_agg(source || ':' || remaining_milli || '/' || received_milli || '@' || coalesce(remaining_cost_millimes::text, '?'), ' ' order by stock_date, fifo_seq, seq)
  from public.stock_lots where product_id = ('c4000000-0000-0000-0000-00000000000' || p_product)::uuid
$$;
grant execute on all functions in schema pg_temp to authenticated;

select pg_temp.expect_eq((select (products, stock, movements, sales, items) from upgrade_snapshot)::text,
  (select ((select jsonb_agg(to_jsonb(p) order by id) from products p), (select jsonb_agg(to_jsonb(s) order by product_id) from product_stock s),
    (select jsonb_agg(to_jsonb(m) order by seq) from stock_movements m), (select jsonb_agg(to_jsonb(s) order by id) from sales s),
    (select jsonb_agg(to_jsonb(i) order by id) from sale_items i)))::text, 'products, stock, movements, sales and lines are unchanged');
select pg_temp.expect_eq(pg_temp.lots('1'), 'legacy:6000/6000@2700', 'existing stock takes its recorded price: 6 x 0.450 DT');
select pg_temp.expect_eq(pg_temp.lots('2'), 'legacy:930/930@?', 'existing stock without a price has an unknown cost');
select pg_temp.expect_eq(pg_temp.lots('3'), null::text, 'no lot for an empty stock');
select pg_temp.expect_eq(pg_temp.lots('4'), 'legacy:3000/3000@36000', 'a paused product keeps its quantity and its recorded price');
select pg_temp.expect_eq(pg_temp.lots('6'), 'legacy:5000/5000@?', 'a recorded price of zero stays unknown');
select pg_temp.expect_eq(pg_temp.lots('7'), 'legacy:2000/2000@?', 'a price kept through a unit change stays unknown');
select pg_temp.expect_eq(pg_temp.lots('8'), 'legacy:1500500/1500500@67523', 'price per gram: total rounded half up');
select pg_temp.expect_eq((select bool_and(purchase_date is null and stock_date = tunis_date(now()) and cost_source is not distinct from case when total_cost_millimes is not null then 'recorded_price' end) from stock_lots), true, 'opening lots: date of the count, no purchase date, "prix enregistré" when known');
select pg_temp.expect_eq((select count(*) from upgrade_preview)::int, 21, 'the read-only report lists every product');
select pg_temp.expect_eq((select bool_and(v."Coût" = case when l.id is null then 'Aucun lot' when l.total_cost_millimes is null then 'Inconnu' else 'Connu' end
    and v."Coût proposé du lot (DT)" * 1000 is not distinct from l.total_cost_millimes::numeric
    and coalesce(v."Stock restant", 0) * 1000 = coalesce(l.received_milli, 0))
  from upgrade_preview v join products p on p.name = v."Produit" left join stock_lots l on l.product_id = p.id), true, 'and announced exactly the lots created');
select pg_temp.expect_eq((select count(*) from sale_item_costs)::int, 0, 'past sales get no cost');

set role authenticated;
select set_config('request.jwt.claim.sub', 'c1000000-0000-0000-0000-000000000001', false);
select record_stock_movement(jsonb_build_object('id', 'c5000000-0000-0000-0000-000000000001', 'product_id', 'c4000000-0000-0000-0000-000000000001', 'type', 'entry', 'unit', 'piece', 'quantity_milli', 5000, 'unit_cost_millimes', 500, 'purchase_date', public.tunis_date(now())));
select record_sale(jsonb_build_object('id', 'c6000000-0000-0000-0000-000000000002', 'sold_at', now(), 'items', jsonb_build_array(
  jsonb_build_object('id', gen_random_uuid(), 'product_id', 'c4000000-0000-0000-0000-000000000001', 'product_name', 'Produit 1', 'unit_price_millimes', 1000, 'quantity', 8))));
select pg_temp.expect_eq(pg_temp.lots('1'), 'legacy:0/6000@0 purchase:3000/5000@1500', 'the existing stock goes out before the first purchase');
select pg_temp.expect_eq((select cost_status || ':' || unknown_milli || ':' || known_cost_millimes from sale_item_costs where sale_id = 'c6000000-0000-0000-0000-000000000002'), 'complete:0:3700', 'its cost: 6 at the recorded price, 2 at the purchase price');
-- A sale older than lots has no original lot.
select cancel_sale('c6000000-0000-0000-0000-000000000001', 'Erreur');
select cancel_sale('c6000000-0000-0000-0000-000000000001', 'Erreur');
select pg_temp.expect_eq((select string_agg(source || ':' || remaining_milli || '@' || coalesce(remaining_cost_millimes::text, '?'), ' ' order by seq) from stock_lots where source = 'restored'), 'restored:4000@1800 restored:70@?', 'an older sale gives back its quantities once, at the cost of the opening lot');
select pg_temp.expect_eq((select bool_and(st.quantity_milli = (select coalesce(sum(remaining_milli), 0) from stock_lots l where l.product_id = st.product_id)) from product_stock st), true, 'lots add up to the stock');
reset role;
drop table public.upgrade_snapshot;
\echo 'LOTS UPGRADE TESTS PASSED'
