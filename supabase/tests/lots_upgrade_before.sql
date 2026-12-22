-- Phase 14 data, created before the Phase 15.1 migration runs (see lots_upgrade_after.sql).
\set ON_ERROR_STOP on
\set QUIET on

reset role;
insert into auth.users (id, email) values ('c1000000-0000-0000-0000-000000000001', 'upgrade-owner@example.test');
set role authenticated;
select set_config('request.jwt.claim.sub', 'c1000000-0000-0000-0000-000000000001', false);

-- 1: price typed. 2: no price. 3: tracked, empty. 4: paused with a quantity and a price. 5: untracked.
-- 6: price of zero. 7: unit changed, price kept by the form. 8: price per gram.
insert into products (id, category_id, name, price_millimes)
select ('c4000000-0000-0000-0000-00000000000' || n)::uuid, c.id, 'Produit ' || n, 1000 from categories c, generate_series(1, 8) n where c.name = 'Autre';
select configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', 'c4000000-0000-0000-0000-000000000001', 'tracking', true, 'unit', 'piece', 'quantity_milli', 10000, 'purchase_price_millimes', 450));
select configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', 'c4000000-0000-0000-0000-000000000002', 'tracking', true, 'unit', 'kg', 'per_sale_milli', 7, 'quantity_milli', 1000));
select configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', 'c4000000-0000-0000-0000-000000000003', 'tracking', true, 'unit', 'piece', 'quantity_milli', 0));
select configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', 'c4000000-0000-0000-0000-000000000004', 'tracking', true, 'unit', 'box', 'quantity_milli', 3000, 'purchase_price_millimes', 12000));
select configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', 'c4000000-0000-0000-0000-000000000004', 'tracking', false));
select configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', 'c4000000-0000-0000-0000-000000000006', 'tracking', true, 'unit', 'piece', 'quantity_milli', 5000, 'purchase_price_millimes', 0));
select configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', 'c4000000-0000-0000-0000-000000000007', 'tracking', true, 'unit', 'piece', 'quantity_milli', 24000, 'purchase_price_millimes', 300));
select configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', 'c4000000-0000-0000-0000-000000000007', 'tracking', true, 'unit', 'box', 'quantity_milli', 2000, 'purchase_price_millimes', 300));
select configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', 'c4000000-0000-0000-0000-000000000008', 'tracking', true, 'unit', 'g', 'per_sale_milli', 7000, 'quantity_milli', 1500500, 'purchase_price_millimes', 45));
select record_sale(jsonb_build_object('id', 'c6000000-0000-0000-0000-000000000001', 'sold_at', '2026-12-15T10:00:00Z', 'items', jsonb_build_array(
  jsonb_build_object('id', gen_random_uuid(), 'product_id', 'c4000000-0000-0000-0000-000000000001', 'product_name', 'Produit 1', 'unit_price_millimes', 1000, 'quantity', 4),
  jsonb_build_object('id', gen_random_uuid(), 'product_id', 'c4000000-0000-0000-0000-000000000002', 'product_name', 'Produit 2', 'unit_price_millimes', 1000, 'quantity', 10))));
reset role;
create table public.upgrade_snapshot as
select (select jsonb_agg(to_jsonb(p) order by id) from products p) as products, (select jsonb_agg(to_jsonb(s) order by product_id) from product_stock s) as stock,
  (select jsonb_agg(to_jsonb(m) order by seq) from stock_movements m) as movements, (select jsonb_agg(to_jsonb(s) order by id) from sales s) as sales,
  (select jsonb_agg(to_jsonb(i) order by id) from sale_items i) as items;
