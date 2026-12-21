-- Stock management (Phase 14). Run with npm run test:db.
-- Self-contained: its own two owners. Quantities in thousandths of the unit.
\set ON_ERROR_STOP on
\set QUIET on

reset role;

create or replace function pg_temp.expect_code(sql text, code text, label text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    if sqlstate <> code then
      raise exception 'FAIL - % : expected %, got % (%)', label, code, sqlstate, sqlerrm;
    end if;
    raise notice 'ok  - % (% %)', label, sqlstate, sqlerrm;
    return;
  end;
  raise exception 'FAIL - % : expected an error', label;
end $$;

-- Refusals about stock: P0001 with a hint the app relies on.
create or replace function pg_temp.expect_hint(sql text, expected text, label text) returns void language plpgsql as $$
declare v_hint text;
begin
  begin
    execute sql;
  exception when others then
    get stacked diagnostics v_hint = pg_exception_hint;
    if sqlstate <> 'P0001' or v_hint is distinct from expected then
      raise exception 'FAIL - % : expected P0001 / %, got % / % (%)', label, expected, sqlstate, v_hint, sqlerrm;
    end if;
    raise notice 'ok  - % (%)', label, sqlerrm;
    return;
  end;
  raise exception 'FAIL - % : expected an error', label;
end $$;

create or replace function pg_temp.expect_eq(actual anyelement, expected anyelement, label text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAIL - % : expected %, got %', label, expected, actual;
  end if;
  raise notice 'ok  - %', label;
end $$;

create or replace function pg_temp.pid(n int) returns uuid language sql as $$ select ('a4000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.mid(n int) returns uuid language sql as $$ select ('a5000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.sid(n int) returns uuid language sql as $$ select ('a6000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;

-- A sale of several products: lines = [[product number, quantity], ...]
create or replace function pg_temp.sell(p_id int, p_at text, p_lines int[][]) returns public.sales language plpgsql as $$
declare v_items jsonb := '[]'; i int;
begin
  for i in 1 .. array_length(p_lines, 1) loop
    v_items := v_items || jsonb_build_object('id', gen_random_uuid(), 'product_id', pg_temp.pid(p_lines[i][1]),
      'product_name', 'Produit ' || p_lines[i][1], 'unit_price_millimes', 1000, 'quantity', p_lines[i][2]);
  end loop;
  return public.record_sale(jsonb_build_object('id', pg_temp.sid(p_id), 'sold_at', p_at, 'device_id', 'device-test', 'items', v_items));
end $$;

create or replace function pg_temp.move(p_id int, p_product int, p_type text, p_qty bigint, p_unit text default 'piece',
  p_expected bigint default null, p_reason text default null) returns public.stock_movements language sql as $$
  select public.record_stock_movement(jsonb_build_object('id', pg_temp.mid(p_id), 'product_id', pg_temp.pid(p_product),
    'type', p_type, 'unit', p_unit, 'quantity_milli', p_qty, 'expected_milli', p_expected, 'reason', p_reason,
    'occurred_at', '2026-12-15T09:00:00Z', 'device_id', 'device-test'))
$$;

create or replace function pg_temp.qty(p_product int) returns bigint language sql as $$
  select quantity_milli from public.product_stock where product_id = pg_temp.pid(p_product)
$$;

grant execute on all functions in schema pg_temp to anon, authenticated;

insert into auth.users (id, email) values
  ('a1000000-0000-0000-0000-000000000001', 'stock-owner@example.test'),
  ('a1000000-0000-0000-0000-000000000002', 'stock-other@example.test');

set role authenticated;
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000001', false);

insert into products (id, category_id, name, price_millimes)
select pg_temp.pid(n), c.id, 'Produit ' || n, 1000 from categories c, generate_series(1, 6) n where c.name = 'Autre';

-- 1. Existing products: no invented stock, sold exactly as before.
select pg_temp.expect_eq((select count(*) from product_stock)::int, 0, 'existing products have no stock record');
select pg_temp.sell(1, '2026-12-15T08:00:00Z', array[[6, 999]]);
select pg_temp.expect_eq((select total_millimes from sales where id = pg_temp.sid(1)), 999000::bigint, 'untracked product sold without any limit');
select pg_temp.expect_eq((select count(*) from stock_movements)::int, 0, 'untracked sale leaves no movement');

-- 2. Initial stock.
select pg_temp.expect_code($$select configure_stock(jsonb_build_object('id', pg_temp.mid(1), 'product_id', pg_temp.pid(1), 'tracking', true, 'unit', 'piece'))$$, '22023', 'tracking cannot start without a counted quantity');
select configure_stock(jsonb_build_object('id', pg_temp.mid(1), 'product_id', pg_temp.pid(1), 'tracking', true, 'unit', 'piece', 'min_milli', 3000, 'purchase_price_millimes', 450, 'quantity_milli', 10000));
select pg_temp.expect_eq(pg_temp.qty(1), 10000::bigint, 'initial stock recorded (10 pieces)');
select pg_temp.expect_eq((select type || ':' || before_milli || '>' || after_milli from stock_movements where id = pg_temp.mid(1)), 'initial:0>10000', 'initial stock is a movement');
select configure_stock(jsonb_build_object('id', pg_temp.mid(1), 'product_id', pg_temp.pid(1), 'tracking', true, 'unit', 'piece', 'min_milli', 3000, 'purchase_price_millimes', 450, 'quantity_milli', 10000));
select pg_temp.expect_eq((select count(*) from stock_movements where product_id = pg_temp.pid(1))::int, 1, 'initial stock sent twice counts once');
select pg_temp.expect_hint($$select configure_stock(jsonb_build_object('id', pg_temp.mid(2), 'product_id', pg_temp.pid(1), 'tracking', true, 'unit', 'piece', 'quantity_milli', 99000))$$, 'stock_conflict', 'a second initial stock is refused');
select configure_stock(jsonb_build_object('id', pg_temp.mid(3), 'product_id', pg_temp.pid(1), 'tracking', true, 'unit', 'piece', 'min_milli', 4000, 'purchase_price_millimes', 500));
select pg_temp.expect_eq((select quantity_milli || '/' || min_milli || '/' || purchase_price_millimes from product_stock where product_id = pg_temp.pid(1)), '10000/4000/500', 'settings change without touching the quantity');
select pg_temp.expect_code($$select configure_stock(jsonb_build_object('id', pg_temp.mid(4), 'product_id', pg_temp.pid(2), 'tracking', true, 'unit', 'bottle', 'quantity_milli', 1500))$$, '22023', 'half a bottle refused');
select pg_temp.expect_code($$select configure_stock(jsonb_build_object('id', pg_temp.mid(4), 'product_id', pg_temp.pid(2), 'tracking', true, 'unit', 'tonne', 'quantity_milli', 1000))$$, '22023', 'unknown unit refused');
select pg_temp.expect_code($$select configure_stock(jsonb_build_object('id', pg_temp.mid(4), 'product_id', pg_temp.pid(2), 'tracking', true, 'unit', 'piece', 'quantity_milli', -1000))$$, '22023', 'negative stock refused');
select configure_stock(jsonb_build_object('id', pg_temp.mid(5), 'product_id', pg_temp.pid(2), 'tracking', true, 'unit', 'kg', 'per_sale_milli', 7, 'min_milli', 200, 'quantity_milli', 1000));
select pg_temp.expect_eq(pg_temp.qty(2), 1000::bigint, 'coffee tracked in kg, 0.007 kg per cup');

-- 3. Entry, exit, correction; several movements on one product.
select pg_temp.move(10, 1, 'entry', 5000, 'piece', null, 'Livraison');
select pg_temp.move(11, 1, 'exit', 2000, 'piece', null, 'Casse');
select pg_temp.move(12, 1, 'entry', 1000);
select pg_temp.expect_eq(pg_temp.qty(1), 14000::bigint, '10 + 5 - 2 + 1 = 14');
select pg_temp.move(10, 1, 'entry', 5000, 'piece', null, 'Livraison');
select pg_temp.expect_eq(pg_temp.qty(1), 14000::bigint, 'the same entry sent again is not added twice');
select pg_temp.expect_hint($$select pg_temp.move(13, 1, 'exit', 15000)$$, 'stock_insufficient', 'cannot remove more than the stock');
select pg_temp.expect_code($$select pg_temp.move(13, 1, 'entry', 0)$$, '22023', 'zero entry refused');
select pg_temp.expect_code($$select pg_temp.move(13, 1, 'entry', -1000)$$, '22023', 'negative entry refused');
select pg_temp.expect_code($$select pg_temp.move(13, 1, 'entry', 1500)$$, '22023', 'fraction of a piece refused');
select pg_temp.expect_code($$select pg_temp.move(13, 1, 'sale', 1000)$$, '22023', 'a sale movement cannot be made by hand');
select pg_temp.expect_hint($$select pg_temp.move(13, 1, 'entry', 1000, 'kg')$$, 'stock_unit', 'movement in another unit refused');
select pg_temp.expect_hint($$select pg_temp.move(13, 6, 'entry', 1000)$$, 'stock_untracked', 'movement on an untracked product refused');
select pg_temp.move(14, 1, 'correction', 12000, 'piece', 14000, 'Inventaire');
select pg_temp.expect_eq(pg_temp.qty(1), 12000::bigint, 'correction sets the counted quantity');
select pg_temp.expect_eq((select quantity_milli from stock_movements where id = pg_temp.mid(14)), -2000::bigint, 'the correction keeps the difference');
select pg_temp.expect_hint($$select pg_temp.move(15, 1, 'correction', 20000, 'piece', 14000)$$, 'stock_conflict', 'a correction based on an old quantity never overwrites the newer one');
select pg_temp.expect_code($$select pg_temp.move(15, 1, 'correction', 20000)$$, '22023', 'a correction must say which stock it saw');
select pg_temp.expect_eq(pg_temp.qty(1), 12000::bigint, 'refused movements change nothing');
select pg_temp.expect_eq((select string_agg(reason, ',' order by seq) from stock_movements where product_id = pg_temp.pid(1) and reason is not null), 'Stock initial,Livraison,Casse,Inventaire', 'reasons kept in order');
select pg_temp.expect_eq((select bool_and(created_by = owner_id and occurred_at is not null) from stock_movements), true, 'every movement records who and when');

-- 4. Sales deduct.
select pg_temp.sell(2, '2026-12-15T10:00:00Z', array[[1, 2], [2, 10], [6, 3]]);
select pg_temp.expect_eq(pg_temp.qty(1), 10000::bigint, 'sale of 2 deducts 2 pieces');
select pg_temp.expect_eq(pg_temp.qty(2), 930::bigint, '10 cups use 0.070 kg');
select pg_temp.expect_eq((select count(*) from stock_movements where sale_id = pg_temp.sid(2) and type = 'sale')::int, 2, 'one movement per tracked line, none for the untracked one');
select pg_temp.expect_eq((pg_temp.sell(2, '2026-12-15T10:00:00Z', array[[1, 2], [2, 10], [6, 3]])).sale_number, 2, 'duplicate sale request returns the same sale');
select pg_temp.expect_eq(pg_temp.qty(1), 10000::bigint, 'duplicate sale request deducts nothing more');
select pg_temp.expect_eq((select count(*) from stock_movements where sale_id = pg_temp.sid(2))::int, 2, 'duplicate sale request adds no movement');

-- 5. Insufficient stock: the whole sale is refused, nothing is written.
select pg_temp.expect_hint($$select pg_temp.sell(3, '2026-12-15T10:05:00Z', array[[2, 1], [1, 11]])$$, 'stock_insufficient', 'sale above the stock refused');
select pg_temp.expect_eq((select count(*) from sales where id = pg_temp.sid(3))::int, 0, 'no sale recorded');
select pg_temp.expect_eq(pg_temp.qty(1) || '/' || pg_temp.qty(2), '10000/930', 'no product deducted, not even the available one');
select pg_temp.sell(4, '2026-12-15T10:10:00Z', array[[1, 10]]);
select pg_temp.expect_eq(pg_temp.qty(1), 0::bigint, 'the last units can be sold');
select pg_temp.expect_hint($$select pg_temp.sell(5, '2026-12-15T10:11:00Z', array[[1, 1]])$$, 'stock_insufficient', 'nothing left: refused');

-- 6. A refused sale can be sent again, with the same id, after restocking.
select pg_temp.move(16, 1, 'entry', 5000);
select pg_temp.sell(5, '2026-12-15T10:11:00Z', array[[1, 1]]);
select pg_temp.expect_eq(pg_temp.qty(1), 4000::bigint, 'same sale accepted after a stock entry');

-- 7. Cancellation gives back once, what was really deducted.
select configure_stock(jsonb_build_object('id', pg_temp.mid(6), 'product_id', pg_temp.pid(2), 'tracking', true, 'unit', 'kg', 'per_sale_milli', 9, 'min_milli', 200));
select cancel_sale(pg_temp.sid(2), 'Erreur');
select pg_temp.expect_eq(pg_temp.qty(1) || '/' || pg_temp.qty(2), '6000/1000', 'cancelled sale: 2 pieces and 0.070 kg back (not today''s 9 g per cup)');
select cancel_sale(pg_temp.sid(2), 'Encore');
select pg_temp.expect_eq(pg_temp.qty(1) || '/' || pg_temp.qty(2), '6000/1000', 'cancelling twice gives back once');
select pg_temp.expect_eq((select count(*) from stock_movements where sale_id = pg_temp.sid(2) and type = 'sale_cancel')::int, 2, 'one restoration per tracked line');
select pg_temp.expect_eq((pg_temp.sell(2, '2026-12-15T10:00:00Z', array[[1, 2], [2, 10], [6, 3]])).status, 'cancelled', 'a late retry of a cancelled sale stays cancelled');
select pg_temp.expect_eq(pg_temp.qty(1), 6000::bigint, 'and deducts nothing');
select cancel_sale(pg_temp.sid(1), null);
select pg_temp.expect_eq((select count(*) from stock_movements where sale_id = pg_temp.sid(1))::int, 0, 'cancelling an untracked sale touches no stock');

-- 8. Tracking off: sold as before; the history stays; a new count is needed to start again.
select configure_stock(jsonb_build_object('id', pg_temp.mid(7), 'product_id', pg_temp.pid(1), 'tracking', false));
select pg_temp.sell(6, '2026-12-15T11:00:00Z', array[[1, 500]]);
select pg_temp.expect_eq(pg_temp.qty(1), 6000::bigint, 'tracking off: sale above the stock accepted, quantity untouched');
select pg_temp.expect_code($$select configure_stock(jsonb_build_object('id', pg_temp.mid(8), 'product_id', pg_temp.pid(1), 'tracking', true, 'unit', 'piece'))$$, '22023', 'starting again needs a count');
select configure_stock(jsonb_build_object('id', pg_temp.mid(8), 'product_id', pg_temp.pid(1), 'tracking', true, 'unit', 'piece', 'min_milli', 4000, 'purchase_price_millimes', 500, 'quantity_milli', 8000));
select pg_temp.expect_eq(pg_temp.qty(1), 8000::bigint, 'tracking starts again from the counted quantity');
select cancel_sale(pg_temp.sid(6), null);
select pg_temp.expect_eq(pg_temp.qty(1), 8000::bigint, 'a sale made while tracking was off gives nothing back');
select pg_temp.expect_hint($$select configure_stock(jsonb_build_object('id', pg_temp.mid(9), 'product_id', pg_temp.pid(6), 'tracking', false))$$, 'stock_untracked', 'nothing to deactivate on an untracked product');

-- 9. Unit change: new count, old quantity closed at zero, later cancellation leaves a trace only.
select pg_temp.sell(7, '2026-12-15T11:30:00Z', array[[1, 1]]);
select configure_stock(jsonb_build_object('id', pg_temp.mid(20), 'product_id', pg_temp.pid(1), 'tracking', true, 'unit', 'box', 'min_milli', 1000, 'quantity_milli', 2000));
select pg_temp.expect_eq((select unit || ':' || quantity_milli from product_stock where product_id = pg_temp.pid(1)), 'box:2000', 'unit changed with its own count');
select cancel_sale(pg_temp.sid(7), null);
select pg_temp.expect_eq(pg_temp.qty(1), 2000::bigint, 'one piece is not given back as one box');
select pg_temp.expect_eq((select reason from stock_movements where sale_id = pg_temp.sid(7) and type = 'sale_cancel'), 'Unité changée depuis la vente : stock à vérifier', 'but the trace asks for a check');
-- Same unit again, but counted anew in between: the old quantity is not added to the new count.
select pg_temp.sell(20, '2026-12-15T11:40:00Z', array[[1, 1]]);
select pg_temp.expect_eq(pg_temp.qty(1), 1000::bigint, 'one box sold');
select configure_stock(jsonb_build_object('id', pg_temp.mid(21), 'product_id', pg_temp.pid(1), 'tracking', true, 'unit', 'piece', 'quantity_milli', 50000));
select configure_stock(jsonb_build_object('id', pg_temp.mid(22), 'product_id', pg_temp.pid(1), 'tracking', true, 'unit', 'box', 'min_milli', 1000, 'quantity_milli', 2000));
select cancel_sale(pg_temp.sid(20), null);
select pg_temp.expect_eq(pg_temp.qty(1), 2000::bigint, 'unit changed and changed back: the new count is kept');
select cancel_sale(pg_temp.sid(20), null);
select pg_temp.expect_eq((select count(*) || ':' || sum(quantity_milli) from stock_movements where sale_id = pg_temp.sid(20) and type = 'sale_cancel'), '1:0', 'one trace without quantity, also when cancelled twice');
select pg_temp.expect_eq((select status from sales where id = pg_temp.sid(20)), 'cancelled', 'the sale itself is cancelled');
select pg_temp.sell(21, '2026-12-15T11:50:00Z', array[[1, 1]]);
select cancel_sale(pg_temp.sid(21), null);
select pg_temp.expect_eq(pg_temp.qty(1), 2000::bigint, 'a sale made after the last unit change is given back');

-- 10. The journal always explains the quantity.
select pg_temp.expect_eq((select bool_and(s.quantity_milli = (select sum(m.quantity_milli) from stock_movements m where m.product_id = s.product_id)) from product_stock s), true, 'quantity = sum of the movements, for every product');
select pg_temp.expect_eq((select bool_and(before_milli = prev) from (select before_milli, coalesce(lag(after_milli) over (partition by product_id order by seq), 0) as prev from stock_movements) x), true, 'each movement starts where the previous one ended');

-- 11. Nothing can be written directly, changed or deleted.
select pg_temp.expect_code($$update product_stock set quantity_milli = 99000$$, '42501', 'direct change of a quantity refused');
select pg_temp.expect_code($$insert into product_stock (product_id, owner_id, unit, quantity_milli) values (pg_temp.pid(5), 'a1000000-0000-0000-0000-000000000001', 'piece', 1000)$$, '42501', 'direct stock record refused');
select pg_temp.expect_code($$delete from stock_movements$$, '42501', 'deleting movements refused');
select pg_temp.expect_code($$update stock_movements set quantity_milli = 1$$, '42501', 'changing movements refused');
select pg_temp.expect_code($$select apply_stock_movement(gen_random_uuid(), 'a1000000-0000-0000-0000-000000000001', pg_temp.pid(1), 'entry', 1000, null, null, null, now())$$, '42501', 'the internal function is not callable');
select configure_stock(jsonb_build_object('id', pg_temp.mid(25), 'product_id', pg_temp.pid(4), 'tracking', true, 'unit', 'packet', 'quantity_milli', 0));
select pg_temp.expect_code($$delete from products where id = pg_temp.pid(4)$$, '23503', 'a never-sold product with movements cannot be deleted');
delete from products where id = pg_temp.pid(5);
select pg_temp.expect_eq((select count(*) from products where id = pg_temp.pid(5))::int, 0, 'a product without sale or movement can still be deleted');
reset role;
select pg_temp.expect_code($$update stock_movements set reason = 'x' where owner_id = 'a1000000-0000-0000-0000-000000000001'$$, '55000', 'even an administrator cannot edit a movement');
select pg_temp.expect_code($$delete from stock_movements where owner_id = 'a1000000-0000-0000-0000-000000000001'$$, '55000', 'nor delete one by accident');
select pg_temp.expect_code($$insert into stock_movements (id, owner_id, seq, product_id, product_name_snapshot, type, unit, quantity_milli, before_milli, after_milli, sale_id, created_by, occurred_at)
  select gen_random_uuid(), owner_id, 100000, product_id, product_name_snapshot, type, unit, quantity_milli, before_milli, after_milli, sale_id, created_by, occurred_at from stock_movements where sale_id = pg_temp.sid(4) and type = 'sale'$$, '23505', 'the database itself refuses a second deduction of the same sale');
set role authenticated;

-- 12. Closed day: the sale is final, so is its deduction.
select configure_stock(jsonb_build_object('id', pg_temp.mid(30), 'product_id', pg_temp.pid(3), 'tracking', true, 'unit', 'bottle', 'quantity_milli', 5000));
select pg_temp.sell(8, '2026-12-14T10:00:00Z', array[[3, 2]]);
select close_day('2026-12-14', 1, 2000, 0);
select pg_temp.expect_code($$select cancel_sale(pg_temp.sid(8), null)$$, 'P0001', 'cancelling on a closed day refused');
select pg_temp.expect_code($$select pg_temp.sell(9, '2026-12-14T11:00:00Z', array[[3, 1]])$$, 'P0001', 'sale on a closed day refused');
select pg_temp.expect_eq(pg_temp.qty(3), 3000::bigint, 'stock unchanged by both refusals');
select pg_temp.expect_eq((select closure_intact(c) from daily_closures c where business_date = '2026-12-14'), true, 'closing still intact');

-- 13. Consumption: validated sales of the period only.
select pg_temp.expect_eq((select consumed_milli from stock_consumption('2026-12-14', '2026-12-14') where product_id = pg_temp.pid(3)), 2000::bigint, 'consumption of 14 Dec: 2 bottles');
select pg_temp.expect_eq((select consumed_milli from stock_consumption('2026-12-15', '2026-12-15') where product_id = pg_temp.pid(1)), 11000::bigint, 'consumption of 15 Dec: 10 + 1 pieces, cancelled sales excluded');
select pg_temp.expect_eq((select count(*) from stock_consumption('2026-12-15', '2026-12-15') where product_id = pg_temp.pid(2))::int, 0, 'a product whose only sale was cancelled was not consumed');

-- 14. Owner isolation.
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000002', false);
select pg_temp.expect_eq((select count(*) from product_stock)::int + (select count(*) from stock_movements)::int, 0, 'another owner sees no stock and no movement');
select pg_temp.expect_eq((select count(*) from stock_consumption('2026-12-01', '2026-12-31'))::int, 0, 'nor any consumption');
select pg_temp.expect_code($$select pg_temp.move(40, 3, 'entry', 1000, 'bottle')$$, '23503', 'another owner cannot move the stock');
select pg_temp.expect_code($$select pg_temp.move(10, 1, 'entry', 5000)$$, '23505', 'nor reuse a movement id');
select pg_temp.expect_code($$select configure_stock(jsonb_build_object('id', pg_temp.mid(41), 'product_id', pg_temp.pid(3), 'tracking', false))$$, '23503', 'nor change the settings');
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.expect_code($$select pg_temp.move(42, 3, 'entry', 1000, 'bottle')$$, '28000', 'no session: movement refused');
select pg_temp.expect_code($$select configure_stock('{}')$$, '28000', 'no session: settings refused');
set role anon;
select pg_temp.expect_code($$select * from product_stock$$, '42501', 'anon cannot read the stock');
select pg_temp.expect_code($$select * from stock_movements$$, '42501', 'anon cannot read the movements');
select pg_temp.expect_code($$select record_stock_movement('{}')$$, '42501', 'anon cannot record a movement');
select pg_temp.expect_code($$select configure_stock('{}')$$, '42501', 'anon cannot configure the stock');
select pg_temp.expect_code($$select * from stock_consumption('2026-12-01', '2026-12-31')$$, '42501', 'anon cannot read the consumption');
reset role;
\o
\echo 'STOCK TESTS PASSED'
