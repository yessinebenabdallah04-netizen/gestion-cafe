-- Sales tests (Phase 6). Run with npm run test:db.
-- Self-contained: uses its own two owners.
\set ON_ERROR_STOP on
\set QUIET on

reset role;

create or replace function pg_temp.expect_error(sql text, label text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    raise notice 'ok  - % (refused: %)', label, sqlerrm;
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

grant execute on all functions in schema pg_temp to anon, authenticated;

insert into auth.users (id, email) values
  ('77777777-7777-7777-7777-777777777777', 'sales-owner@example.test'),
  ('88888888-8888-8888-8888-888888888888', 'sales-other@example.test');

set role authenticated;
select set_config('request.jwt.claim.sub', '77777777-7777-7777-7777-777777777777', false);

insert into products (id, category_id, name, price_millimes)
select 'f0000000-0000-0000-0000-000000000001', id, 'Express', 1500 from categories where name = 'Café';
insert into products (id, category_id, name, price_millimes)
select 'f0000000-0000-0000-0000-000000000002', id, 'Citronnade', 2250 from categories where name = 'Jus';

-- A sale with two lines: totals computed by the server, snapshots stored
select record_sale('{"id":"f1000000-0000-0000-0000-000000000001","sold_at":"2026-12-11T08:15:00Z","device_id":"test","items":[
  {"id":"f2000000-0000-0000-0000-000000000001","product_id":"f0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":2},
  {"id":"f2000000-0000-0000-0000-000000000002","product_id":"f0000000-0000-0000-0000-000000000002","product_name":"Citronnade","unit_price_millimes":2250,"quantity":1}]}');
select pg_temp.expect_eq((select total_millimes from sales where id = 'f1000000-0000-0000-0000-000000000001'), 5250::bigint, 'total recomputed in integer millimes (2 x 1.500 + 2.250)');
select pg_temp.expect_eq((select item_count from sales where id = 'f1000000-0000-0000-0000-000000000001'), 3, 'item count is the sum of quantities');
select pg_temp.expect_eq((select subtotal_millimes from sale_items where id = 'f2000000-0000-0000-0000-000000000001'), 3000::bigint, 'line subtotal stored');
select pg_temp.expect_eq((select sale_number from sales where id = 'f1000000-0000-0000-0000-000000000001'), 1, 'first sale gets number 1');
select pg_temp.expect_eq((select business_date from sales where id = 'f1000000-0000-0000-0000-000000000001'), '2026-12-11'::date, 'business date in Africa/Tunis');

-- Snapshots survive product edits
update products set name = 'Express serré', price_millimes = 1800 where id = 'f0000000-0000-0000-0000-000000000001';
select pg_temp.expect_eq((select product_name_snapshot || ' ' || unit_price_millimes from sale_items where id = 'f2000000-0000-0000-0000-000000000001'), 'Express 1500', 'name and price snapshot unchanged after product edit');
select pg_temp.expect_eq((select total_millimes from sales where id = 'f1000000-0000-0000-0000-000000000001'), 5250::bigint, 'sale total unchanged after product edit');

-- Duplicate submission: same id twice creates one sale
select record_sale('{"id":"f1000000-0000-0000-0000-000000000001","sold_at":"2026-12-11T08:15:00Z","items":[{"product_id":"f0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":9}]}');
select pg_temp.expect_eq((select count(*) from sales)::int, 1, 'resubmitting the same sale id creates nothing');
select pg_temp.expect_eq((select total_millimes from sales where id = 'f1000000-0000-0000-0000-000000000001'), 5250::bigint, 'resubmission does not change the stored sale');

-- Validation in the database
select pg_temp.expect_error($$select record_sale('{"id":"f1000000-0000-0000-0000-0000000000e1","items":[{"product_id":"f0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":1000}]}')$$, 'quantity above 999 refused');
select pg_temp.expect_error($$select record_sale('{"id":"f1000000-0000-0000-0000-0000000000e2","items":[{"product_id":"f0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":-1}]}')$$, 'negative quantity refused');
select pg_temp.expect_error($$select record_sale('{"id":"f1000000-0000-0000-0000-0000000000e3","items":[{"product_id":"f0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":1.5}]}')$$, 'fractional quantity refused');
select pg_temp.expect_error($$select record_sale('{"id":"f1000000-0000-0000-0000-0000000000e4","items":[{"product_id":"f0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":"1.5","quantity":1}]}')$$, 'fractional millimes refused');
select pg_temp.expect_error($$select record_sale('{"id":"f1000000-0000-0000-0000-0000000000e5","items":[{"product_id":"f0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":10000001,"quantity":1}]}')$$, 'unit price above 10 000 DT refused');
select pg_temp.expect_error($$select record_sale('{"id":"f1000000-0000-0000-0000-0000000000e6","items":[{"product_id":"f0000000-0000-0000-0000-000000000001","product_name":"   ","unit_price_millimes":1500,"quantity":1}]}')$$, 'blank product name snapshot refused');
select pg_temp.expect_error($$select record_sale('{"id":"f1000000-0000-0000-0000-0000000000e7","items":[{"product_id":"f0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":1},{"product_id":"f0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":2}]}')$$, 'same product twice in one sale refused');
select pg_temp.expect_error($$select record_sale(jsonb_build_object('id','f1000000-0000-0000-0000-0000000000e8','sold_at',(now() + interval '1 hour')::text,'items',jsonb_build_array(jsonb_build_object('product_id','f0000000-0000-0000-0000-000000000001','product_name','Express','unit_price_millimes',1500,'quantity',1))))$$, 'sale dated in the future refused');
select pg_temp.expect_error($$select record_sale(jsonb_build_object('id','f1000000-0000-0000-0000-0000000000e9','items',(select jsonb_agg(jsonb_build_object('product_id', gen_random_uuid(),'product_name','x','unit_price_millimes',1000,'quantity',1)) from generate_series(1, 51))))$$, 'more than 50 lines refused');
select pg_temp.expect_error($$select record_sale('{"id":"f1000000-0000-0000-0000-0000000000ea","items":"nope"}')$$, 'items that are not a list refused');
select pg_temp.expect_error($$insert into sales (id, sale_number, sold_at, business_date, total_millimes, item_count) values (gen_random_uuid(), 99, now(), current_date, 1000, 1)$$, 'direct insert into sales refused (functions only)');
select pg_temp.expect_error($$update sales set total_millimes = 1 where id = 'f1000000-0000-0000-0000-000000000001'$$, 'direct update of a sale refused');
select pg_temp.expect_error($$delete from sale_items$$, 'direct delete of sale items refused');
select pg_temp.expect_eq((select count(*) from sales)::int, 1, 'refused attempts left no sale behind');

-- Second sale, then cancellation keeps history but leaves revenue
select record_sale('{"id":"f1000000-0000-0000-0000-000000000002","sold_at":"2026-12-11T09:00:00Z","items":[{"product_id":"f0000000-0000-0000-0000-000000000002","product_name":"Citronnade","unit_price_millimes":2250,"quantity":2}]}');
select pg_temp.expect_eq((select sale_number from sales where id = 'f1000000-0000-0000-0000-000000000002'), 2, 'sale numbers are sequential per owner');
select pg_temp.expect_eq((select revenue_millimes from daily_summary('2026-12-11', '2026-12-11')), 9750::bigint, 'revenue counts validated sales');
select cancel_sale('f1000000-0000-0000-0000-000000000002', 'Test annulation');
select cancel_sale('f1000000-0000-0000-0000-000000000002');
select pg_temp.expect_eq((select status || ' ' || cancel_reason from sales where id = 'f1000000-0000-0000-0000-000000000002'), 'cancelled Test annulation', 'cancelled sale kept with its reason (second cancel is a no-op)');
select pg_temp.expect_eq((select count(*) from sale_items where sale_id = 'f1000000-0000-0000-0000-000000000002')::int, 1, 'cancelled sale keeps its items');
select pg_temp.expect_eq((select revenue_millimes from daily_summary('2026-12-11', '2026-12-11')), 5250::bigint, 'cancelled sale excluded from revenue');
select pg_temp.expect_eq((select quantity_sold from product_stats('2026-12-11', '2026-12-11') where product_id = 'f0000000-0000-0000-0000-000000000002'), 1::bigint, 'cancelled sale excluded from product statistics');
select pg_temp.expect_error($$select cancel_sale('f1000000-0000-0000-0000-0000000000ff')$$, 'cancelling an unknown sale refused');
select pg_temp.expect_error($$select cancel_sale('f1000000-0000-0000-0000-000000000001', repeat('x', 201))$$, 'cancel reason longer than 200 refused');

-- Owner isolation
select set_config('request.jwt.claim.sub', '88888888-8888-8888-8888-888888888888', false);
select pg_temp.expect_eq((select count(*) from sales)::int, 0, 'other owner sees no sales');
select pg_temp.expect_eq((select count(*) from sale_items)::int, 0, 'other owner sees no sale items');
select pg_temp.expect_error($$select cancel_sale('f1000000-0000-0000-0000-000000000001')$$, 'other owner cannot cancel the sale');
select pg_temp.expect_error($$select record_sale('{"id":"f1000000-0000-0000-0000-0000000000eb","items":[{"product_id":"f0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1,"quantity":1}]}')$$, 'other owner cannot sell the owner''s product');
reset role;
select pg_temp.expect_eq((select status from sales where id = 'f1000000-0000-0000-0000-000000000001'), 'validated', 'owner sale untouched by the other owner');
\o
\echo 'SALES TESTS PASSED'
