-- Purchase lots and FIFO costing (Phase 15.1). Run with npm run test:db.
-- Self-contained: its own two owners. Quantities in thousandths of the unit, costs in millimes.
-- Simultaneous sales are tested on a real PostgreSQL: scripts/test-db.sh.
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

create or replace function pg_temp.pid(n int) returns uuid language sql as $$ select ('b4000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.mid(n int) returns uuid language sql as $$ select ('b5000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.sid(n int) returns uuid language sql as $$ select ('b6000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;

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

-- A purchase: cost = extra keys such as {"unit_cost_millimes": 800}.
create or replace function pg_temp.buy(p_id int, p_product int, p_qty bigint, p_date text, p_cost jsonb default '{}', p_unit text default 'piece')
returns public.stock_movements language sql as $$
  select public.record_stock_movement(jsonb_build_object('id', pg_temp.mid(p_id), 'product_id', pg_temp.pid(p_product), 'type', 'entry',
    'unit', p_unit, 'quantity_milli', p_qty, 'occurred_at', '2026-12-15T09:00:00Z', 'purchase_date', p_date) || p_cost)
$$;

create or replace function pg_temp.track(p_id int, p_product int, p_qty bigint, p_extra jsonb default '{}') returns public.product_stock language sql as $$
  select public.configure_stock(jsonb_build_object('id', pg_temp.mid(p_id), 'product_id', pg_temp.pid(p_product), 'tracking', true,
    'unit', 'piece', 'quantity_milli', p_qty) || p_extra)
$$;

-- Lots in FIFO order: "remaining/received@remaining cost", costs "?" when unknown.
create or replace function pg_temp.lots(p_product int) returns text language sql as $$
  select string_agg(remaining_milli || '/' || received_milli || '@' || coalesce(remaining_cost_millimes::text, '?'), ' ' order by stock_date, fifo_seq, seq)
  from public.stock_lots where product_id = pg_temp.pid(p_product)
$$;

-- Lots used by a sale line, in the order used: "quantity@cost".
create or replace function pg_temp.used(p_sale int, p_product int, p_type text default 'sale') returns text language sql as $$
  select string_agg(a.quantity_milli || '@' || coalesce(a.cost_millimes::text, '?'), ' ' order by a.position)
  from public.stock_movements m join public.stock_lot_allocations a on a.movement_id = m.id
  where m.sale_id = pg_temp.sid(p_sale) and m.product_id = pg_temp.pid(p_product) and m.type = p_type
$$;

create or replace function pg_temp.cost(p_sale int, p_product int) returns text language sql as $$
  select cost_status || ':' || coalesce(cogs_millimes::text, '?') || ':' || coalesce(unit_cost_millimes::text, '?')
  from public.sale_item_costs where sale_id = pg_temp.sid(p_sale) and product_id = pg_temp.pid(p_product)
$$;

grant execute on all functions in schema pg_temp to anon, authenticated;

insert into auth.users (id, email) values
  ('b1000000-0000-0000-0000-000000000001', 'lots-owner@example.test'),
  ('b1000000-0000-0000-0000-000000000002', 'lots-other@example.test');

set role authenticated;
select set_config('request.jwt.claim.sub', 'b1000000-0000-0000-0000-000000000001', false);

insert into products (id, category_id, name, price_millimes)
select pg_temp.pid(n), c.id, 'Produit ' || n, 1000 from categories c, generate_series(1, 12) n where c.name = 'Autre';

-- 1. One sale, one lot; partial then complete consumption.
select pg_temp.track(1, 1, 0);
select pg_temp.expect_eq((select count(*) from stock_lots where product_id = pg_temp.pid(1))::int, 0, 'an empty first count creates no lot');
select pg_temp.buy(2, 1, 10000, '2026-12-01', '{"unit_cost_millimes": 800, "reference": " BL-17 "}');
select pg_temp.expect_eq((select source || '|' || unit_cost_millimes || '|' || total_cost_millimes || '|' || purchase_date || '|' || reference || '|' || status from stock_lots where movement_id = pg_temp.mid(2)),
  'purchase|800|8000|2026-12-01|BL-17|available', 'a purchase creates a lot with its cost, date and reference');
select pg_temp.sell(1, '2026-12-15T10:00:00Z', array[[1, 4]]);
select pg_temp.expect_eq(pg_temp.lots(1), '6000/10000@4800', 'partial consumption of one lot');
select pg_temp.expect_eq(pg_temp.cost(1, 1), 'complete:3200:800', 'the sale line keeps its cost');
select pg_temp.expect_eq((select quantity || '/' || consumed_milli from sale_item_costs where sale_id = pg_temp.sid(1)), '4/4000', 'and the quantity sold');
select pg_temp.sell(2, '2026-12-15T10:01:00Z', array[[1, 6]]);
select pg_temp.expect_eq(pg_temp.lots(1), '0/10000@0', 'complete consumption leaves neither quantity nor cost');
select pg_temp.expect_eq((select status from stock_lots where movement_id = pg_temp.mid(2)), 'exhausted', 'an empty lot is exhausted');

-- 2. FIFO order: purchase date, whatever the order of entry; several lots in one sale.
select pg_temp.track(10, 2, 0);
select pg_temp.buy(11, 2, 10000, '2026-12-05', '{"unit_cost_millimes": 900}');
select pg_temp.buy(12, 2, 10000, '2026-12-02', '{"unit_cost_millimes": 800}');
select pg_temp.expect_eq(pg_temp.lots(2), '10000/10000@8000 10000/10000@9000', 'each purchase keeps its own lot and price');
select pg_temp.sell(10, '2026-12-15T10:02:00Z', array[[2, 12]]);
select pg_temp.expect_eq(pg_temp.used(10, 2), '-10000@-8000 -2000@-1800', 'the oldest purchase first, then the next one');
select pg_temp.expect_eq(pg_temp.cost(10, 2), 'complete:9800:817', 'cost of 12 = 8.000 + 1.800 DT; unit cost rounded, total exact');
select pg_temp.expect_eq(pg_temp.lots(2), '0/10000@0 8000/10000@7200', 'what remains keeps its own cost');

-- 3. Same purchase date: the order recorded by the server decides.
select pg_temp.track(20, 3, 0);
select pg_temp.buy(22, 3, 1000, '2026-12-03', '{"unit_cost_millimes": 100}');
select pg_temp.buy(21, 3, 1000, '2026-12-03', '{"unit_cost_millimes": 200}');
select pg_temp.buy(23, 3, 1000, '2026-12-03', '{"unit_cost_millimes": 300}');
select pg_temp.sell(20, '2026-12-15T10:03:00Z', array[[3, 1]]);
select pg_temp.sell(21, '2026-12-15T10:03:00Z', array[[3, 1]]);
select pg_temp.sell(22, '2026-12-15T10:03:00Z', array[[3, 1]]);
select pg_temp.expect_eq(pg_temp.cost(20, 3) || ' ' || pg_temp.cost(21, 3) || ' ' || pg_temp.cost(22, 3), 'complete:100:100 complete:200:200 complete:300:300', 'identical dates: first recorded, first out');

-- 4. History never changes.
select pg_temp.buy(13, 2, 5000, '2026-11-01', '{"unit_cost_millimes": 5000}');
select configure_stock(jsonb_build_object('id', pg_temp.mid(14), 'product_id', pg_temp.pid(2), 'tracking', true, 'unit', 'piece', 'purchase_price_millimes', 7777));
update products set price_millimes = 9000 where id = pg_temp.pid(2);
select pg_temp.expect_eq(pg_temp.cost(10, 2) || ' ' || pg_temp.used(10, 2), 'complete:9800:817 -10000@-8000 -2000@-1800', 'a later purchase, even dated earlier, and new prices leave a past cost unchanged');
select pg_temp.expect_eq(pg_temp.lots(2), '5000/5000@25000 0/10000@0 8000/10000@7200', 'nor do they change the other lots');

-- 5. Cancellation: back to the original lots, once.
select cancel_sale(pg_temp.sid(10), 'Erreur');
select pg_temp.expect_eq(pg_temp.lots(2), '5000/5000@25000 10000/10000@8000 10000/10000@9000', 'both original lots are whole again, the third is untouched');
select pg_temp.expect_eq(pg_temp.used(10, 2, 'sale_cancel'), '10000@8000 2000@1800', 'the restoration mirrors the allocation');
select pg_temp.expect_eq(pg_temp.used(10, 2) || ' ' || pg_temp.cost(10, 2), '-10000@-8000 -2000@-1800 complete:9800:817', 'the original allocation and cost are kept');
select pg_temp.expect_eq((select status from stock_lots where movement_id = pg_temp.mid(12)), 'available', 'an exhausted lot is available again');
select cancel_sale(pg_temp.sid(10), 'Encore');
select pg_temp.expect_eq(pg_temp.lots(2), '5000/5000@25000 10000/10000@8000 10000/10000@9000', 'cancelling twice restores once');
select pg_temp.sell(10, '2026-12-15T10:02:00Z', array[[2, 12]]);
select pg_temp.expect_eq(pg_temp.lots(2), '5000/5000@25000 10000/10000@8000 10000/10000@9000', 'a late retry of the cancelled sale consumes nothing');

-- 6. Unknown cost: never zero, never guessed, sold normally.
select pg_temp.track(30, 4, 3000);
select pg_temp.expect_eq(pg_temp.lots(4), '3000/3000@?', 'a count without a price has an unknown cost');
select pg_temp.expect_eq((select stock_date = public.tunis_date(now()) and purchase_date is null and cost_source is null from stock_lots where movement_id = pg_temp.mid(30)), true, 'an opening lot has a stock date, no purchase date');
select pg_temp.move(31, 4, 'entry', 2000);
select pg_temp.buy(32, 4, 5000, '2026-12-15', '{"unit_cost_millimes": 500}');
select pg_temp.expect_eq(pg_temp.lots(4), '2000/2000@? 5000/5000@2500 3000/3000@?', 'an entry without a price is a lot of unknown cost');
select pg_temp.sell(30, '2026-12-15T10:10:00Z', array[[4, 1]]);
select pg_temp.expect_eq(pg_temp.cost(30, 4), 'unknown:?:?', 'unknown cost stays unknown');
select pg_temp.sell(31, '2026-12-15T10:11:00Z', array[[4, 3]]);
select pg_temp.expect_eq(pg_temp.cost(31, 4), 'partial:?:?', 'a partly known cost gives no total');
select pg_temp.expect_eq((select unknown_milli || '/' || known_cost_millimes from sale_item_costs where sale_id = pg_temp.sid(31)), '1000/1000', 'the unknown quantity and the known part are both kept');
select pg_temp.expect_eq((select quantity_sold || '/' || revenue_millimes from product_stats('2026-12-15', '2026-12-15') where product_id = pg_temp.pid(4)), '4/4000', 'sales statistics count these sales in full');
select cancel_sale(pg_temp.sid(31), null);
select pg_temp.expect_eq(pg_temp.lots(4), '1000/2000@? 5000/5000@2500 3000/3000@?', 'cancelled: known and unknown lots both restored');
select pg_temp.track(33, 5, 2000, '{"unit_cost_millimes": 0}');
select pg_temp.sell(32, '2026-12-15T10:12:00Z', array[[5, 1], [12, 2]]);
select pg_temp.expect_eq(pg_temp.cost(32, 5), 'complete:0:0', 'a cost of zero exists only when it was typed');
select pg_temp.expect_eq((select count(*) from sale_item_costs where product_id = pg_temp.pid(12))::int, 0, 'an untracked product has no cost line');

-- 7. Exact costs: grams, millilitres, rounding.
select configure_stock(jsonb_build_object('id', pg_temp.mid(40), 'product_id', pg_temp.pid(6), 'tracking', true, 'unit', 'ml', 'per_sale_milli', 150000, 'quantity_milli', 1000000, 'total_cost_millimes', 1400));
select pg_temp.expect_eq((select unit_cost_millimes || '/' || total_cost_millimes from stock_lots where product_id = pg_temp.pid(6)), '1/1400', '1 L of milk at 1.400 DT tracked in mL keeps its exact total');
select pg_temp.sell(40, '2026-12-15T10:20:00Z', array[[6, 1]]);
select pg_temp.sell(41, '2026-12-15T10:20:00Z', array[[6, 5]]);
select pg_temp.expect_eq(pg_temp.cost(40, 6) || ' ' || pg_temp.cost(41, 6), 'complete:210:210 complete:1050:210', '150 mL cost 0.210 DT, not 0.150');
select pg_temp.track(41, 7, 3000, '{"total_cost_millimes": 1000}');
select pg_temp.sell(42, '2026-12-15T10:21:00Z', array[[7, 1]]);
select pg_temp.sell(43, '2026-12-15T10:21:00Z', array[[7, 1]]);
select pg_temp.sell(44, '2026-12-15T10:21:00Z', array[[7, 1]]);
select pg_temp.expect_eq((select string_agg(cogs_millimes::text, '+' order by cogs_millimes) || '=' || sum(cogs_millimes) from sale_item_costs where product_id = pg_temp.pid(7)), '333+333+334=1000', 'rounding never loses a millime');

-- 8. Exits, corrections, unit change.
select pg_temp.track(50, 8, 5000, '{"unit_cost_millimes": 100}');
select pg_temp.move(51, 8, 'exit', 2000, 'piece', null, 'Casse');
select pg_temp.expect_eq(pg_temp.lots(8), '3000/5000@300', 'an exit consumes the lots too');
select pg_temp.move(52, 8, 'correction', 1000, 'piece', 3000, 'Inventaire');
select pg_temp.move(53, 8, 'correction', 4000, 'piece', 1000, 'Inventaire');
select pg_temp.expect_eq(pg_temp.lots(8), '3000/3000@? 1000/5000@100', 'stock found by a count has an unknown cost');
select pg_temp.expect_eq((select count(*) from sale_item_costs where product_id = pg_temp.pid(8))::int, 0, 'losses are not a cost of sales');
select pg_temp.sell(50, '2026-12-15T10:30:00Z', array[[8, 1]]);
select pg_temp.track(54, 8, 2000, '{"unit": "box", "unit_cost_millimes": 1200}');
select pg_temp.expect_eq(pg_temp.lots(8), '0/3000@? 0/5000@0 2000/2000@2400', 'a new unit closes the old lots and opens a new one');
select cancel_sale(pg_temp.sid(50), null);
select pg_temp.expect_eq(pg_temp.lots(8), '0/3000@? 0/5000@0 2000/2000@2400', 'a sale in the old unit restores no lot (Phase 14 rule)');
select configure_stock(jsonb_build_object('id', pg_temp.mid(55), 'product_id', pg_temp.pid(8), 'tracking', false));
select pg_temp.sell(51, '2026-12-15T10:31:00Z', array[[8, 1]]);
select pg_temp.expect_eq((select count(*) from sale_item_costs where sale_id = pg_temp.sid(51))::int, 0, 'tracking paused: no lot used, no cost');

-- 9. Refused requests change nothing; repeated ones count once.
select pg_temp.expect_hint($$select pg_temp.sell(60, '2026-12-15T10:40:00Z', array[[1, 1], [2, 3]])$$, 'stock_insufficient', 'sale refused for one product');
select pg_temp.expect_eq(pg_temp.lots(2), '5000/5000@25000 10000/10000@8000 10000/10000@9000', 'no lot consumed for the other product');
select pg_temp.buy(11, 2, 10000, '2026-12-05', '{"unit_cost_millimes": 900}');
select pg_temp.expect_eq((select count(*) from stock_lots where product_id = pg_temp.pid(2))::int, 3, 'the same purchase sent twice makes one lot');
select pg_temp.sell(61, '2026-12-15T10:41:00Z', array[[2, 7]]);
select pg_temp.sell(61, '2026-12-15T10:41:00Z', array[[2, 7]]);
select pg_temp.expect_eq(pg_temp.lots(2), '0/5000@0 8000/10000@6400 10000/10000@9000', 'the same sale sent twice consumes once');
select pg_temp.expect_code($$select pg_temp.buy(60, 2, 1000, '2026-12-05', '{"unit_cost_millimes": -1}')$$, '22023', 'negative cost refused');
select pg_temp.expect_code($$select pg_temp.buy(60, 2, 1000, '2026-12-05', '{"unit_cost_millimes": 10000001}')$$, '22023', 'cost above the price limit refused');
select pg_temp.expect_code($$select pg_temp.buy(60, 2, 1000, '2026-12-05', '{"total_cost_millimes": 10000001}')$$, '22023', 'also when given as a total');
select pg_temp.expect_code($$select pg_temp.buy(60, 2, 1000, '2026-12-05', '{"unit_cost_millimes": 1.5}')$$, '22P02', 'fraction of a millime refused');
select pg_temp.expect_code($$select pg_temp.buy(60, 2, 1000, '2026-12-05', '{"unit_cost_millimes": 1, "total_cost_millimes": 1}')$$, '22023', 'unit cost and total together refused');
select pg_temp.expect_code($$select pg_temp.buy(60, 2, 1000, '2999-01-01')$$, '22023', 'future purchase date refused');
select pg_temp.expect_code($$select record_stock_movement(jsonb_build_object('id', pg_temp.mid(60), 'product_id', pg_temp.pid(2), 'type', 'exit', 'unit', 'piece', 'quantity_milli', 1000, 'unit_cost_millimes', 5))$$, '22023', 'only an entry can carry a purchase');
select pg_temp.expect_code($$select configure_stock(jsonb_build_object('id', pg_temp.mid(60), 'product_id', pg_temp.pid(2), 'tracking', true, 'unit', 'piece', 'unit_cost_millimes', 5))$$, '22023', 'settings cannot change the cost of the stock');

-- 10. Closed day: the sale, its cost and its lots are final.
select pg_temp.sell(70, '2026-12-13T10:00:00Z', array[[2, 1]]);
select close_day('2026-12-13', 1, 1000, 0);
select pg_temp.expect_code($$select cancel_sale(pg_temp.sid(70), null)$$, 'P0001', 'cancelling on a closed day refused');
select pg_temp.expect_eq(pg_temp.lots(2), '0/5000@0 7000/10000@5600 10000/10000@9000', 'its lot is untouched');
select pg_temp.expect_eq((select strpos(c::text, 'cost') + strpos(c::text, 'cogs') from daily_closures c where business_date = '2026-12-13'), 0, 'the closing contains no cost');
select pg_temp.expect_eq(strpos((select to_jsonb(s) from filtered_sales() s limit 1)::text || stats_report('2026-12-15', '2026-12-15')::text || (select to_jsonb(i) from sale_items i limit 1)::text, 'cost'), 0, 'nor do sales, sale lines and sales statistics');

-- 11. The books always balance.
select pg_temp.expect_eq((select bool_and(st.quantity_milli = (select coalesce(sum(remaining_milli), 0) from stock_lots l where l.product_id = st.product_id)) from product_stock st), true, 'lots add up to the stock, for every product');
select pg_temp.expect_eq((select bool_and(l.received_milli + a.qty = l.remaining_milli and (l.total_cost_millimes is null or l.total_cost_millimes + a.cost = l.remaining_cost_millimes))
  from stock_lots l cross join lateral (select coalesce(sum(quantity_milli), 0) as qty, coalesce(sum(cost_millimes), 0) as cost from stock_lot_allocations where lot_id = l.id) a), true, 'each lot = received + allocations, in quantity and in cost');
select pg_temp.expect_eq((select bool_and(m.quantity_milli = (select sum(quantity_milli) from stock_lot_allocations a where a.movement_id = m.id)) from stock_movements m where m.quantity_milli < 0), true, 'every outgoing movement is fully allocated');

-- 12. Nothing can be written directly, changed or deleted.
select pg_temp.expect_code($$update stock_lots set remaining_milli = 1$$, '42501', 'direct change of a lot refused');
select pg_temp.expect_code($$insert into stock_lots (owner_id, product_id, movement_id, seq, source, unit, purchase_date, received_milli, remaining_milli) values ('b1000000-0000-0000-0000-000000000001', pg_temp.pid(1), pg_temp.mid(1), 999, 'purchase', 'piece', '2026-12-01', 1000, 1000)$$, '42501', 'direct lot refused');
select pg_temp.expect_code($$delete from stock_lot_allocations$$, '42501', 'deleting allocations refused');
select pg_temp.expect_code($$update sale_item_costs set known_cost_millimes = 0$$, '42501', 'changing a sale cost refused');
select pg_temp.expect_code($$truncate sale_item_costs$$, '42501', 'truncate refused');
select pg_temp.expect_code($$select apply_stock_movement(gen_random_uuid(), 'b1000000-0000-0000-0000-000000000001', pg_temp.pid(1), 'entry', 1000, null, null, null, now())$$, '42501', 'the internal function is not callable');
select pg_temp.expect_code($$select stock_cost_input('{}', 1)$$, '42501', 'nor its helper');
reset role;
select pg_temp.expect_code($$update stock_lots set unit_cost_millimes = 1, total_cost_millimes = 1, remaining_cost_millimes = 0 where product_id = pg_temp.pid(1)$$, '55000', 'even an administrator cannot change the cost of a lot');
select pg_temp.expect_code($$update sale_item_costs set known_cost_millimes = 1$$, '55000', 'nor of a sale');
select pg_temp.expect_code($$delete from stock_lot_allocations where owner_id = 'b1000000-0000-0000-0000-000000000001'$$, '55000', 'nor delete an allocation');
select pg_temp.expect_eq((select count(*) from pg_proc where proname = 'apply_stock_movement')::int, 1, 'one version of the internal function');
set role authenticated;

-- 13. Owner isolation.
select set_config('request.jwt.claim.sub', 'b1000000-0000-0000-0000-000000000002', false);
select pg_temp.expect_eq((select count(*) from stock_lots)::int + (select count(*) from stock_lot_allocations)::int + (select count(*) from sale_item_costs)::int, 0, 'another owner sees no lot, allocation or cost');
select pg_temp.expect_code($$select pg_temp.buy(80, 2, 1000, '2026-12-05', '{"unit_cost_millimes": 1}')$$, '23503', 'another owner cannot add a lot');
select pg_temp.expect_code($$select pg_temp.buy(11, 2, 1000, '2026-12-05')$$, '23505', 'nor reuse a purchase id');
select pg_temp.expect_code($$select cancel_sale(pg_temp.sid(61), null)$$, 'P0002', 'nor restore lots by cancelling a sale');
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.expect_code($$select pg_temp.buy(81, 2, 1000, '2026-12-05')$$, '28000', 'no session: purchase refused');
set role anon;
select pg_temp.expect_code($$select * from stock_lots$$, '42501', 'anon cannot read the lots');
select pg_temp.expect_code($$select * from stock_lot_allocations$$, '42501', 'anon cannot read the allocations');
select pg_temp.expect_code($$select * from sale_item_costs$$, '42501', 'anon cannot read the costs');
reset role;

-- 14. Price typed with the first count ("prix enregistré").
set role authenticated;
select set_config('request.jwt.claim.sub', 'b1000000-0000-0000-0000-000000000001', false);
select pg_temp.track(100, 9, 3000, '{"purchase_price_millimes": 450}');
select pg_temp.expect_eq((select source || ':' || cost_source || ':' || unit_cost_millimes || ':' || total_cost_millimes || ':' || coalesce(purchase_date::text, 'no date') from stock_lots where product_id = pg_temp.pid(9)),
  'opening:recorded_price:450:1350:no date', 'a price typed with the first count is the cost of the counted stock');
select configure_stock(jsonb_build_object('id', pg_temp.mid(101), 'product_id', pg_temp.pid(9), 'tracking', true, 'unit', 'piece', 'purchase_price_millimes', 999));
select pg_temp.expect_eq(pg_temp.lots(9), '3000/3000@1350', 'changing that price later changes no lot');
select pg_temp.move(102, 9, 'entry', 1000);
select pg_temp.expect_eq((select coalesce(total_cost_millimes::text, '?') || ':' || coalesce(purchase_date::text, 'no date') from stock_lots where movement_id = pg_temp.mid(102)), '?:no date', 'a new entry without a price does not inherit it, and gets no invented date');
select configure_stock(jsonb_build_object('id', pg_temp.mid(103), 'product_id', pg_temp.pid(9), 'tracking', true, 'unit', 'box', 'purchase_price_millimes', 999, 'quantity_milli', 2000));
select pg_temp.expect_eq((select coalesce(total_cost_millimes::text, '?') from stock_lots where movement_id = pg_temp.mid(103)), '?', 'after a unit change the recorded price is not trusted');
select pg_temp.track(104, 10, 1000, '{"purchase_price_millimes": 0}');
select pg_temp.expect_eq(pg_temp.lots(10), '1000/1000@?', 'a recorded price of zero is unknown');

-- 15. Completing or correcting a cost: only what remains, never the past.
create or replace function pg_temp.fix(p_id int, p_lot int, p_seen bigint, p_cost jsonb) returns public.stock_lots language sql as $$
  select public.set_lot_cost(jsonb_build_object('id', pg_temp.mid(p_id), 'lot_id', (select id from public.stock_lots where movement_id = pg_temp.mid(p_lot)), 'remaining_milli', p_seen) || p_cost)
$$;
select pg_temp.track(110, 11, 10000);
-- Bought today, like the count above: the count stays first in FIFO order whatever the day of the run.
select pg_temp.buy(111, 11, 5000, public.tunis_date(now())::text, '{"unit_cost_millimes": 700}');
select pg_temp.sell(110, '2026-12-15T12:00:00Z', array[[11, 4]]);
select pg_temp.fix(112, 110, 6000, '{"unit_cost_millimes": 500}');
select pg_temp.expect_eq((select string_agg(remaining_milli || '@' || coalesce(remaining_cost_millimes::text, '?'), ' ' order by seq) from stock_lots where product_id = pg_temp.pid(11)), '0@? 5000@3500 6000@3000', 'the 6 remaining units get the cost, in a new lot');
select pg_temp.expect_eq((select n.cost_source || ':' || (n.stock_date = o.stock_date and n.fifo_seq = o.fifo_seq and n.source = o.source) from stock_lots n join stock_lots o on o.id = n.replaces_lot_id where n.movement_id = pg_temp.mid(112)), 'completed:true', 'it keeps the place and origin of the old one');
select pg_temp.expect_eq(pg_temp.qty(11) || ':' || (select type || quantity_milli || reason from stock_movements where id = pg_temp.mid(112)), '11000:correction0Coût d''achat complété', 'the stock does not move, the history says why');
select pg_temp.expect_eq(pg_temp.cost(110, 11) || ' ' || pg_temp.used(110, 11), 'unknown:?:? -4000@?', 'the past sale stays unknown, its allocation unchanged');
select pg_temp.fix(112, 110, 6000, '{"unit_cost_millimes": 500}');
select pg_temp.expect_eq((select count(*) from stock_lots where product_id = pg_temp.pid(11))::int, 3, 'sent twice, done once');
select pg_temp.sell(111, '2026-12-15T12:01:00Z', array[[11, 1]]);
select pg_temp.expect_eq(pg_temp.cost(111, 11), 'complete:500:500', 'the next sale uses the completed lot first');
select cancel_sale(pg_temp.sid(110), null);
select pg_temp.expect_eq((select remaining_milli || '@' || coalesce(remaining_cost_millimes::text, '?') from stock_lots where movement_id = pg_temp.mid(110)), '4000@?', 'a past sale cancelled later goes back to its original lot, still unknown');
select pg_temp.fix(113, 110, 4000, '{"total_cost_millimes": 1999}');
select pg_temp.expect_eq((select remaining_milli || '@' || remaining_cost_millimes || '/' || unit_cost_millimes from stock_lots where movement_id = pg_temp.mid(113)), '4000@1999/500', 'which can be completed in turn');
select pg_temp.fix(114, 111, 5000, '{"unit_cost_millimes": 650}');
select pg_temp.expect_eq((select n.remaining_cost_millimes || ':' || n.purchase_date || ':' || o.unit_cost_millimes || ':' || m.reason from stock_lots n join stock_lots o on o.id = n.replaces_lot_id join stock_movements m on m.id = n.movement_id where n.movement_id = pg_temp.mid(114)), '3250:' || public.tunis_date(now()) || ':700:Coût d''achat corrigé', 'a wrong known cost is corrected the same way, the old lot keeps its own');
select cancel_sale(pg_temp.sid(111), null);
select pg_temp.expect_eq((select remaining_milli || '@' || remaining_cost_millimes from stock_lots where movement_id = pg_temp.mid(112)), '6000@3000', 'a sale of a completed lot goes back to that lot');
select pg_temp.expect_hint($$select pg_temp.fix(115, 112, 9000, '{"unit_cost_millimes": 1}')$$, 'stock_conflict', 'refused if the remaining quantity changed meanwhile');
select pg_temp.expect_hint($$select pg_temp.fix(115, 111, 0, '{"unit_cost_millimes": 1}')$$, 'stock_conflict', 'refused on an exhausted lot');
select pg_temp.expect_code($$select pg_temp.fix(115, 112, 6000, '{}')$$, '22023', 'a cost is required');
select pg_temp.expect_code($$select pg_temp.fix(102, 112, 6000, '{"unit_cost_millimes": 1}')$$, '23505', 'the id of another movement is refused');
select pg_temp.expect_eq((select bool_and(st.quantity_milli = (select coalesce(sum(remaining_milli), 0) from stock_lots l where l.product_id = st.product_id)) from product_stock st), true, 'lots still add up to the stock');
select pg_temp.expect_eq((select bool_and(l.received_milli + a.qty = l.remaining_milli and (l.total_cost_millimes is null or l.total_cost_millimes + a.cost = l.remaining_cost_millimes))
  from stock_lots l cross join lateral (select coalesce(sum(quantity_milli), 0) as qty, coalesce(sum(cost_millimes), 0) as cost from stock_lot_allocations where lot_id = l.id) a), true, 'and each lot still equals received + allocations');
select set_config('test.lot', (select id::text from stock_lots where movement_id = pg_temp.mid(112)), false);
select set_config('request.jwt.claim.sub', 'b1000000-0000-0000-0000-000000000002', false);
select pg_temp.expect_code($$select set_lot_cost(jsonb_build_object('id', pg_temp.mid(116), 'lot_id', current_setting('test.lot'), 'remaining_milli', 6000, 'unit_cost_millimes', 1))$$, 'P0002', 'another owner cannot change a lot');
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.expect_code($$select set_lot_cost('{}')$$, '28000', 'no session: refused');
set role anon;
select pg_temp.expect_code($$select set_lot_cost('{}')$$, '42501', 'anon cannot change a cost');
reset role;

-- 16. The guards let an account be deleted with its lots. (An account with sales
-- cannot be deleted since Phase 3: sale_items keeps its products.)
set role authenticated;
select set_config('request.jwt.claim.sub', 'b1000000-0000-0000-0000-000000000002', false);
insert into products (id, category_id, name, price_millimes) select pg_temp.pid(50), c.id, 'Autre produit', 1000 from categories c where c.name = 'Autre';
select pg_temp.track(90, 50, 5000, '{"unit_cost_millimes": 100}');
select pg_temp.move(91, 50, 'exit', 1000);
reset role;
delete from auth.users where id = 'b1000000-0000-0000-0000-000000000002';
select pg_temp.expect_eq((select count(*) from stock_lots where owner_id = 'b1000000-0000-0000-0000-000000000002')::int, 0, 'account deleted with its lots');
\o
\echo 'LOTS TESTS PASSED'
