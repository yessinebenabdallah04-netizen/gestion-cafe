-- Purchases, losses and profit reports (Phase 15.2 to 15.7). Run with npm run test:db.
-- Self-contained: its own two owners. Expected figures are worked out by hand in the comments.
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

create or replace function pg_temp.pid(n int) returns uuid language sql as $$ select ('c4000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.mid(n int) returns uuid language sql as $$ select ('c5000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.sid(n int) returns uuid language sql as $$ select ('c6000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;

-- lines = [[product number, quantity], ...], one dinar each
create or replace function pg_temp.vend(p_id int, p_day text, p_lines int[][]) returns public.sales language sql as $$
  select public.record_sale(jsonb_build_object('id', pg_temp.sid(p_id), 'sold_at', p_day || 'T10:00:00Z', 'device_id', 'device-test', 'items',
    (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'product_id', pg_temp.pid(p_lines[i][1]), 'product_name', 'Produit ' || p_lines[i][1],
      'unit_price_millimes', 1000, 'quantity', p_lines[i][2])) from generate_series(1, array_length(p_lines, 1)) i)))
$$;

create or replace function pg_temp.note(p_id int, p_product int, p_type text, p_qty bigint, p_day text, p_more jsonb default '{}')
returns public.stock_movements language sql as $$
  select public.record_stock_movement(jsonb_build_object('id', pg_temp.mid(p_id), 'product_id', pg_temp.pid(p_product), 'type', p_type,
    'unit', 'piece', 'quantity_milli', p_qty, 'occurred_at', p_day || 'T09:00:00Z', 'device_id', 'device-test') || p_more)
$$;

create or replace function pg_temp.cancel(p_id int, p_purchase int, p_remaining bigint, p_reason text default 'Erreur') returns public.stock_movements language sql as $$
  select public.cancel_purchase(jsonb_build_object('id', pg_temp.mid(p_id), 'purchase_id', pg_temp.mid(p_purchase), 'remaining_milli', p_remaining,
    'reason', p_reason, 'device_id', 'device-test'))
$$;

create or replace function pg_temp.purchase(p_id int) returns text language sql as $$
  select status || ' left=' || remaining_milli || ' cancelled=' || cancelled_milli || ' cost=' || net_cost_millimes || ' unknown=' || unknown_milli
  from public.purchase_rows() where id = pg_temp.mid(p_id)
$$;

create or replace function pg_temp.stock(p_product int) returns text language sql as $$
  select (e ->> 'quantity_milli') || ' value=' || (e ->> 'value') || ' unknown=' || (e ->> 'unknown_milli') || ' ' || (e ->> 'consistent')
  from jsonb_array_elements(public.stock_report()) e where (e ->> 'product_id')::uuid = pg_temp.pid(p_product)
$$;

grant execute on all functions in schema pg_temp to anon, authenticated;

insert into auth.users (id, email) values
  ('c1000000-0000-0000-0000-000000000001', 'purchases-owner@example.test'),
  ('c1000000-0000-0000-0000-000000000002', 'purchases-other@example.test');

set role authenticated;
select set_config('request.jwt.claim.sub', 'c1000000-0000-0000-0000-000000000001', false);
insert into public.categories (id, owner_id, name, sort_order) values
  ('c2000000-0000-0000-0000-000000000001', auth.uid(), 'Boissons test', 90), ('c2000000-0000-0000-0000-000000000002', auth.uid(), 'Eaux test', 91);
insert into public.products (id, owner_id, category_id, name, price_millimes) values
  (pg_temp.pid(1), auth.uid(), 'c2000000-0000-0000-0000-000000000001', 'Café glacé', 1000),
  (pg_temp.pid(2), auth.uid(), 'c2000000-0000-0000-0000-000000000002', 'Eau', 1000),
  (pg_temp.pid(3), auth.uid(), 'c2000000-0000-0000-0000-000000000001', 'Thé', 1000);
select public.configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', pg_temp.pid(n), 'tracking', true, 'unit', 'piece', 'quantity_milli', 0))
from generate_series(1, 2) n;

-- ---- purchases, sales, losses ------------------------------------------------

select pg_temp.note(11, 1, 'entry', 10000, '2026-12-10', '{"unit_cost_millimes": 500, "purchase_date": "2026-12-10", "supplier": " Grossiste Médina ", "reference": "F-1", "reason": "Livraison du matin"}');
select pg_temp.note(13, 2, 'entry', 10000, '2026-12-10');
select pg_temp.vend(1, '2026-12-11', '{{1,4},{2,2},{3,1}}');
select pg_temp.note(12, 1, 'entry', 10000, '2026-12-12', '{"total_cost_millimes": 6000, "purchase_date": "2026-12-12", "reference": "F-2"}');
select pg_temp.vend(2, '2026-12-13', '{{1,8}}');
select pg_temp.note(21, 1, 'loss', 1000, '2026-12-14', '{"reason": "Casse"}');
select pg_temp.note(22, 2, 'exit', 1000, '2026-12-14', '{"reason": "Usage interne"}');
select pg_temp.note(23, 1, 'correction', 6000, '2026-12-14', '{"expected_milli": 7000, "reason": "Comptage"}');
select pg_temp.note(24, 2, 'correction', 8000, '2026-12-14', '{"expected_milli": 7000, "reason": "Comptage"}');
select pg_temp.vend(3, '2026-12-14', '{{2,1}}');
select public.cancel_sale(pg_temp.sid(3), 'Erreur');

select pg_temp.expect_eq((select supplier from public.stock_movements where id = pg_temp.mid(11)), 'Grossiste Médina', 'the supplier is kept with the purchase');
select pg_temp.expect_eq((select quantity_milli from public.stock_movements where id = pg_temp.mid(21)), -1000::bigint, 'a loss leaves the stock and is journalled');
select pg_temp.expect_eq((pg_temp.note(21, 1, 'loss', 1000, '2026-12-14', '{"reason": "Casse"}')).seq, (select seq from public.stock_movements where id = pg_temp.mid(21)), 'the same loss sent twice counts once');
select pg_temp.expect_code($$select pg_temp.note(90, 1, 'loss', 1000, '2026-12-14')$$, '22023', 'a loss needs a reason');
select pg_temp.expect_hint($$select pg_temp.note(90, 1, 'loss', 7000, '2026-12-14', '{"reason": "Vol"}')$$, 'stock_insufficient', 'a loss cannot exceed the stock');
select pg_temp.expect_code($$select pg_temp.note(90, 1, 'loss', 1000, '2026-12-14', '{"reason": "Vol", "supplier": "X"}')$$, '22023', 'only an entry has a supplier');
select pg_temp.expect_code($$select pg_temp.note(90, 1, 'entry', 0, '2026-12-14', '{"unit_cost_millimes": 1}')$$, '22023', 'a purchase of zero is refused');
select pg_temp.expect_code($$select pg_temp.note(90, 1, 'entry', 1000, '2026-12-14', '{"unit_cost_millimes": -1}')$$, '22023', 'a negative price is refused');
select pg_temp.expect_code($$select pg_temp.note(90, 1, 'purchase_cancel', 1000, '2026-12-14')$$, '22023', 'a cancellation has its own function');
select pg_temp.expect_code(format($$select pg_temp.note(90, 1, 'entry', 1000, '2026-12-14', '{"supplier": "%s"}')$$, repeat('x', 81)), '22023', 'a supplier name has a maximum length');

-- ---- profit report -------------------------------------------------------------
-- Sale 1: 4 coffees (4 x 500 = 2000), 2 waters of unknown cost, 1 tea not tracked. Sale 2: 8 coffees = 6 x 500 + 2 x 600 = 4200.

create or replace function pg_temp.report(p_path text[], p_from date default '2026-12-10', p_to date default '2026-12-14') returns text language sql as $$
  select public.profit_report(p_from, p_to) #>> p_path
$$;
grant execute on function pg_temp.report(text[], date, date) to authenticated;

select pg_temp.expect_eq(pg_temp.report('{totals}')::jsonb, '{"revenue": 15000, "sales": 2, "items": 15, "known_revenue": 12000, "known_items": 12, "cost": 6200}'::jsonb,
  'revenue counts every validated sale; cost covers only the lines whose cost is known');
select pg_temp.expect_eq(pg_temp.report('{purchases}')::jsonb, '{"count": 3, "cost": 11000, "unknown_count": 1}'::jsonb, 'purchases are apart from the cost of sales');
select pg_temp.expect_eq(pg_temp.report('{movements}')::jsonb,
  '{"loss": {"count": 1, "cost": 600, "unknown_count": 0}, "exit": {"count": 1, "cost": 0, "unknown_count": 1}, "adjust_out": {"count": 1, "cost": 600, "unknown_count": 0}, "adjust_in": {"count": 1, "cost": 0, "unknown_count": 1}}'::jsonb,
  'losses, exits and count differences each have their figure, unknown costs flagged');
select pg_temp.expect_eq((select string_agg((d ->> 'stock_value') || '/' || (d ->> 'stock_unknown'), ' ' order by d ->> 'date') from jsonb_array_elements(pg_temp.report('{days}')::jsonb) d),
  '5000/1 3000/1 9000/1 4800/1 3600/1', 'stock value at the end of each day');
select pg_temp.expect_eq((select string_agg((d ->> 'revenue') || '-' || (d ->> 'known_revenue') || '-' || (d ->> 'cost'), ' ' order by d ->> 'date') from jsonb_array_elements(pg_temp.report('{days}')::jsonb) d),
  '0-0-0 7000-4000-2000 0-0-0 8000-8000-4200 0-0-0', 'sales, covered revenue and cost of each day');
select pg_temp.expect_eq(pg_temp.report('{products}')::jsonb - 'x', jsonb_build_array(
  jsonb_build_object('id', pg_temp.pid(1), 'name', 'Café glacé', 'category', 'Boissons test', 'quantity', 12, 'revenue', 12000, 'known_quantity', 12, 'known_revenue', 12000, 'cost', 6200),
  jsonb_build_object('id', pg_temp.pid(2), 'name', 'Eau', 'category', 'Eaux test', 'quantity', 2, 'revenue', 2000, 'known_quantity', 0, 'known_revenue', 0, 'cost', 0),
  jsonb_build_object('id', pg_temp.pid(3), 'name', 'Thé', 'category', 'Boissons test', 'quantity', 1, 'revenue', 1000, 'known_quantity', 0, 'known_revenue', 0, 'cost', 0)), 'profit by product');
select pg_temp.expect_eq((select string_agg((c ->> 'name') || ':' || (c ->> 'revenue') || ':' || (c ->> 'known_revenue') || ':' || (c ->> 'cost'), ' ' order by c ->> 'name') from jsonb_array_elements(pg_temp.report('{categories}')::jsonb) c),
  'Boissons test:13000:12000:6200 Eaux test:2000:0:0', 'profit by category');
select pg_temp.expect_eq(jsonb_array_length(pg_temp.report('{months}')::jsonb) || ' ' || pg_temp.report('{months,0,month}') || ' ' || pg_temp.report('{months,11}'),
  '12 2026-01 ' || '{"cost": 6200, "month": "2026-12", "revenue": 15000, "known_revenue": 12000}'::jsonb::text, 'the twelve months that end with the period');
select pg_temp.expect_eq(pg_temp.report('{totals,revenue}', '2026-12-12', '2026-12-12') || ' ' || pg_temp.report('{months,11,revenue}', '2026-12-12', '2026-12-12'), '0 7000', 'a period without sales is zero, months stop at the end of the period');
select pg_temp.expect_eq(pg_temp.report('{totals,revenue}')::bigint, (select sum(revenue_millimes)::bigint from public.daily_summary('2026-12-10', '2026-12-14')), 'same revenue as the existing statistics');
select pg_temp.expect_code($$select public.profit_report('2026-12-14', '2026-12-10')$$, '22023', 'a reversed period is refused');
select pg_temp.expect_code($$select public.profit_report('2025-01-01', '2026-12-10')$$, '22023', 'a period is at most 366 days');

select pg_temp.expect_eq(pg_temp.stock(1), '6000 value=3600 unknown=0 true', 'stock report: known value from the lots');
select pg_temp.expect_eq(pg_temp.stock(2), '8000 value=0 unknown=8000 true', 'stock report: unknown cost is flagged, not valued at zero');
select pg_temp.expect_eq((select e ->> 'tracking' from jsonb_array_elements(public.stock_report()) e where (e ->> 'product_id')::uuid = pg_temp.pid(3)), 'false', 'stock report: products that are not tracked are listed');

-- ---- movements -------------------------------------------------------------------

create or replace function pg_temp.journal(p jsonb) returns text language sql as $$
  select string_agg((e ->> 'type') || ':' || coalesce(e ->> 'total_cost', '?'), ' ' order by (e ->> 'seq')::bigint)
  from jsonb_array_elements(public.movements_report(p)) e
$$;
grant execute on function pg_temp.journal(jsonb) to authenticated;
select pg_temp.expect_eq(pg_temp.journal(jsonb_build_object('product_id', pg_temp.pid(1), 'from', '2026-12-10', 'to', '2026-12-14')),
  'entry:5000 sale:2000 entry:6000 sale:4200 loss:600 correction:600', 'each movement has its cost');
select pg_temp.expect_eq(pg_temp.journal(jsonb_build_object('product_id', pg_temp.pid(2), 'from', '2026-12-10', 'to', '2026-12-14')),
  'entry:? sale:? exit:? correction:? sale:?', 'an unknown cost stays unknown in the journal');
select pg_temp.expect_eq(pg_temp.journal('{"types": ["loss", "exit"]}'), 'loss:600 exit:?', 'filter by type');
select pg_temp.expect_eq(pg_temp.journal('{"category_id": "c2000000-0000-0000-0000-000000000002", "types": ["entry"]}'), 'entry:?', 'filter by category');
select pg_temp.expect_eq(pg_temp.journal('{"from": "2026-12-12", "to": "2026-12-12"}'), 'entry:6000', 'filter by date');
select pg_temp.expect_eq(pg_temp.journal('{"search": "MEDINA"}'), 'entry:5000', 'search without accents or capitals');
select pg_temp.expect_eq(pg_temp.journal('{"search": "f-2"}'), 'entry:6000', 'search by reference');
select pg_temp.expect_eq(jsonb_array_length(public.movements_report('{"limit": 2}')) , 2, 'one page at a time');
select pg_temp.expect_eq((select jsonb_array_length(e -> 'lots') || ' ' || (e ->> 'unit_cost') from jsonb_array_elements(public.movements_report('{"types": ["sale"]}')) e where (e ->> 'total_cost') = '4200'),
  '2 525', 'the detail lists the lots a sale used');

-- ---- cancellation of a purchase -----------------------------------------------------

select pg_temp.expect_eq(pg_temp.purchase(11), 'used left=0 cancelled=0 cost=5000 unknown=0', 'a purchase entirely sold');
select pg_temp.expect_eq(pg_temp.purchase(12), 'partly_used left=6000 cancelled=0 cost=6000 unknown=0', 'a purchase partly sold');
select pg_temp.expect_hint($$select pg_temp.cancel(31, 11, 0)$$, 'stock_conflict', 'a purchase entirely used cannot be cancelled');
select pg_temp.expect_hint($$select pg_temp.cancel(31, 12, 7000)$$, 'stock_conflict', 'nothing is cancelled if the remaining quantity changed');
select pg_temp.expect_eq((pg_temp.cancel(31, 12, 6000)).quantity_milli, -6000::bigint, 'cancelling takes back what remains');
select pg_temp.expect_eq((pg_temp.cancel(31, 12, 6000)).after_milli, 0::bigint, 'the same cancellation sent twice counts once');
select pg_temp.expect_eq(pg_temp.purchase(12), 'partly_cancelled left=0 cancelled=6000 cost=2400 unknown=0', 'the sold part of a cancelled purchase keeps its cost');
select pg_temp.expect_eq(pg_temp.report('{totals,cost}') || ' ' || pg_temp.report('{purchases,cost}'), '6200 7400', 'past cost of sales unchanged; purchases = sold 6200 + lost 600 + missing 600');
select pg_temp.expect_eq(pg_temp.stock(1), '0 value=0 unknown=0 true', 'the stock and its value follow');

select public.cancel_sale(pg_temp.sid(2), 'Erreur');
select pg_temp.expect_eq(pg_temp.stock(1), '8000 value=4200 unknown=0 true', 'a sale cancelled later gives back to its own lots');
select pg_temp.expect_eq(pg_temp.purchase(12), 'partly_cancelled left=2000 cancelled=6000 cost=2400 unknown=0', 'the returned part belongs to the purchase again');
select pg_temp.cancel(32, 12, 2000);
select pg_temp.expect_eq(pg_temp.purchase(12), 'partly_cancelled left=0 cancelled=8000 cost=1200 unknown=0', 'and can be cancelled in its turn');
select pg_temp.expect_eq(pg_temp.stock(1), '6000 value=3000 unknown=0 true', 'a cancellation takes from its purchase, not from the oldest lot');
select pg_temp.expect_eq(pg_temp.report('{totals}')::jsonb - 'items' - 'known_items', '{"revenue": 7000, "sales": 1, "known_revenue": 4000, "cost": 2000}'::jsonb, 'a cancelled sale leaves revenue and cost');

-- ---- cost completed later --------------------------------------------------------------

select pg_temp.expect_eq(pg_temp.purchase(13), 'partly_used left=7000 cancelled=0 cost=0 unknown=10000', 'a purchase without a price has an unknown cost');
select public.set_lot_cost(jsonb_build_object('id', pg_temp.mid(41), 'lot_id', l.id, 'remaining_milli', 7000, 'unit_cost_millimes', 100))
from public.stock_lots l where l.movement_id = pg_temp.mid(13);
select pg_temp.expect_eq(pg_temp.purchase(13), 'partly_used left=7000 cancelled=0 cost=700 unknown=3000', 'completing the price covers what remains, never what was sold');
select pg_temp.expect_eq(pg_temp.report('{totals,known_revenue}'), '4000', 'past sales stay without a known cost');
select pg_temp.expect_eq(pg_temp.stock(2), '8000 value=700 unknown=1000 true', 'a corrected cost is not counted twice in the stock value');
select pg_temp.cancel(42, 13, 7000);
select pg_temp.expect_eq(pg_temp.purchase(13), 'partly_cancelled left=0 cancelled=7000 cost=0 unknown=3000', 'cancelling also takes the lot with the corrected cost');

-- ---- correction of a purchase nobody has used ----------------------------------------------

create or replace function pg_temp.fix(p_cancel int, p_purchase int, p_seen bigint, p_new int, p_qty bigint, p_product int default 2) returns public.stock_movements language sql as $$
  select public.replace_purchase(jsonb_build_object(
    'cancel', jsonb_build_object('id', pg_temp.mid(p_cancel), 'purchase_id', pg_temp.mid(p_purchase), 'remaining_milli', p_seen, 'reason', 'Correction de la saisie'),
    'entry', jsonb_build_object('id', pg_temp.mid(p_new), 'product_id', pg_temp.pid(p_product), 'type', 'entry', 'unit', 'piece', 'quantity_milli', p_qty,
      'unit_cost_millimes', 350, 'purchase_date', '2026-12-09')))
$$;
grant execute on function pg_temp.fix(int, int, bigint, int, bigint, int) to authenticated;
select pg_temp.note(51, 2, 'entry', 5000, '2026-12-14', '{"unit_cost_millimes": 300}');
select pg_temp.fix(52, 51, 5000, 53, 6000);
select pg_temp.fix(52, 51, 5000, 53, 6000);
select pg_temp.expect_eq(pg_temp.purchase(51), 'cancelled left=0 cancelled=5000 cost=0 unknown=0', 'the wrong purchase is cancelled and stays in the history');
select pg_temp.expect_eq(pg_temp.purchase(53), 'in_stock left=6000 cancelled=0 cost=2100 unknown=0', 'the right one is entered once, even sent twice');
select pg_temp.expect_eq((public.purchases_report('{"to": "2026-12-09"}') - 'rows')::text, '{"cost": 2100, "count": 1, "cancelled_count": 0, "unknown_count": 0}'::jsonb::text, 'purchases by date, corrected ones counted once');
select pg_temp.vend(4, '2026-12-15', '{{2,1}}');
select pg_temp.expect_hint($$select pg_temp.fix(54, 53, 5000, 55, 1000)$$, 'stock_conflict', 'a purchase already used cannot be replaced');
select pg_temp.expect_eq(pg_temp.purchase(53), 'partly_used left=5000 cancelled=0 cost=2100 unknown=0', 'and nothing of it was cancelled');
select pg_temp.expect_code($$select pg_temp.fix(54, 53, 5000, 55, 1000, 1)$$, '22023', 'a correction keeps the product');

select pg_temp.expect_eq((select string_agg(e ->> 'reference', ' ' order by o) from jsonb_array_elements(public.purchases_report(jsonb_build_object('product_id', pg_temp.pid(1))) -> 'rows') with ordinality x (e, o)), 'F-2 F-1', 'purchases of a product, latest first');
select pg_temp.expect_eq((select (e ->> 'reference') from jsonb_array_elements(public.purchases_report(jsonb_build_object('product_id', pg_temp.pid(1), 'before_day', '2026-12-12', 'before_seq', (select seq from public.stock_movements where id = pg_temp.mid(12)))) -> 'rows') e), 'F-1', 'the next page starts after the last purchase shown');
select pg_temp.expect_eq(public.purchases_report('{"search": "medina"}') ->> 'count', '1', 'search a purchase by supplier');

-- ---- change of unit: neither a loss nor an adjustment --------------------------------------

select public.configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', pg_temp.pid(1), 'tracking', true, 'unit', 'box', 'quantity_milli', 1000));
select pg_temp.expect_eq((public.profit_report(public.tunis_date(now()), public.tunis_date(now())) #>> '{movements,adjust_out,count}'), '0', 'a change of unit is not a difference of count');

-- ---- another owner, nobody, and direct writes ----------------------------------------------

select set_config('request.jwt.claim.sub', 'c1000000-0000-0000-0000-000000000002', false);
select pg_temp.expect_eq((select count(*) from public.purchase_rows()), 0::bigint, 'another owner sees no purchase');
select pg_temp.expect_eq(public.movements_report('{}')::text || public.stock_report()::text, '[][]', 'nor movement, nor stock');
select pg_temp.expect_eq(pg_temp.report('{totals,revenue}') || pg_temp.report('{products}') || pg_temp.report('{purchases,cost}') || pg_temp.report('{days,3,stock_value}'), '0[]00', 'nor any figure');
select pg_temp.expect_code($$select pg_temp.cancel(91, 53, 5000)$$, '22023', 'another owner cannot cancel a purchase');
select pg_temp.expect_code($$select pg_temp.fix(91, 53, 5000, 92, 1000)$$, '22023', 'nor replace it');
select set_config('request.jwt.claim.sub', 'c1000000-0000-0000-0000-000000000001', false);
select pg_temp.expect_code($$update public.stock_movements set supplier = 'x' where id = pg_temp.mid(53)$$, '42501', 'a purchase cannot be written directly');
select pg_temp.expect_code($$select public.apply_stock_movement(gen_random_uuid(), auth.uid(), pg_temp.pid(1), 'loss', -1000, 'x', null, null, now())$$, '42501', 'the internal function is not callable');
select set_config('request.jwt.claim.sub', '', false);
reset role;
set role anon;
select pg_temp.expect_code($$select public.profit_report('2026-12-10', '2026-12-14')$$, '42501', 'nothing without signing in: profit');
select pg_temp.expect_code($$select public.stock_report()$$, '42501', 'nothing without signing in: stock');
select pg_temp.expect_code($$select public.movements_report('{}')$$, '42501', 'nothing without signing in: movements');
select pg_temp.expect_code($$select public.purchases_report('{}')$$, '42501', 'nothing without signing in: purchases');
select pg_temp.expect_code($$select public.cancel_purchase('{}')$$, '42501', 'nothing without signing in: cancellation');
reset role;
select pg_temp.expect_code($$update public.stock_movements set supplier = 'x' where id = pg_temp.mid(53)$$, '55000', 'even an administrator cannot rewrite a purchase');

\echo 'PURCHASE AND PROFIT TESTS PASSED'
