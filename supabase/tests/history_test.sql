-- Sales history filter tests (owner's Phase 9). Run with npm run test:db.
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

-- Sale numbers matching the filters, in history order (newest first).
create or replace function pg_temp.nums(p_from date, p_to date, p_status text, p_number integer, p_product uuid) returns text
language sql as $$
  select coalesce(string_agg(sale_number::text, ',' order by sold_at desc, sale_number desc), '')
  from public.filtered_sales(p_from, p_to, p_status, p_number, p_product)
$$;

-- "completed cancelled revenue items average [product quantity / revenue]"
create or replace function pg_temp.summary(p_from date, p_to date, p_status text, p_number integer, p_product uuid) returns text
language sql as $$
  select concat_ws(' ', s ->> 'completed', s ->> 'cancelled', s ->> 'revenue', s ->> 'items', s ->> 'average',
                   s -> 'product' ->> 'quantity', s -> 'product' ->> 'revenue')
  from (select public.sales_history_summary(p_from, p_to, p_status, p_number, p_product) as s) x
$$;

grant execute on all functions in schema pg_temp to anon, authenticated;

insert into auth.users (id, email) values
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'history-owner@example.test'),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'history-other@example.test');

set role authenticated;
select set_config('request.jwt.claim.sub', 'dddddddd-dddd-dddd-dddd-dddddddddddd', false);

insert into products (id, category_id, name, price_millimes)
select 'a0000000-0000-0000-0000-000000000001', id, 'Express', 1500 from categories where name = 'Café';
insert into products (id, category_id, name, price_millimes)
select 'a0000000-0000-0000-0000-000000000002', id, 'Citronnade', 2250 from categories where name = 'Jus';
insert into products (id, category_id, name, price_millimes)
select 'a0000000-0000-0000-0000-000000000003', id, 'Ancien sirop', 2000 from categories where name = 'Autre';
insert into products (id, category_id, name, price_millimes)
select 'a0000000-0000-0000-0000-000000000004', id, 'Jamais vendu', 1000 from categories where name = 'Autre';

-- n° 1: 23:30 UTC on 8 Dec = 00:30 on 9 Dec in Tunis (3.000 DT)
select record_sale('{"id":"a1000000-0000-0000-0000-000000000001","sold_at":"2026-12-08T23:30:00Z","items":[{"product_id":"a0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":2}]}');
-- n° 2: 9 Dec 11:00 Tunis, Citronnade + Ancien sirop (4.250 DT)
select record_sale('{"id":"a1000000-0000-0000-0000-000000000002","sold_at":"2026-12-09T10:00:00Z","items":[
  {"product_id":"a0000000-0000-0000-0000-000000000002","product_name":"Citronnade","unit_price_millimes":2250,"quantity":1},
  {"product_id":"a0000000-0000-0000-0000-000000000003","product_name":"Ancien sirop","unit_price_millimes":2000,"quantity":1}]}');
-- n° 3: 9 Dec 23:30 Tunis, cancelled (1.500 DT)
select record_sale('{"id":"a1000000-0000-0000-0000-000000000003","sold_at":"2026-12-09T22:30:00Z","items":[{"product_id":"a0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":1}]}');
select cancel_sale('a1000000-0000-0000-0000-000000000003', 'Erreur de saisie');
-- n° 4: 23:30 UTC on 9 Dec = 00:30 on 10 Dec in Tunis (6.000 DT)
select record_sale('{"id":"a1000000-0000-0000-0000-000000000004","sold_at":"2026-12-09T23:30:00Z","items":[{"product_id":"a0000000-0000-0000-0000-000000000003","product_name":"Ancien sirop","unit_price_millimes":2000,"quantity":3}]}');
-- n° 5: 10 Dec 13:00 Tunis, Express + 2 Citronnade (6.000 DT)
select record_sale('{"id":"a1000000-0000-0000-0000-000000000005","sold_at":"2026-12-10T12:00:00Z","items":[
  {"product_id":"a0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":1},
  {"product_id":"a0000000-0000-0000-0000-000000000002","product_name":"Citronnade","unit_price_millimes":2250,"quantity":2}]}');

-- The product sold as "Ancien sirop" at 2.000 DT is then renamed, repriced and deactivated.
update products set name = 'Sirop menthe', price_millimes = 2500, is_active = false where id = 'a0000000-0000-0000-0000-000000000003';

-- No filter
select pg_temp.expect_eq(pg_temp.nums(null, null, null, null, null), '5,4,3,2,1', 'no filter: every sale, newest first');
select pg_temp.expect_eq(pg_temp.summary(null, null, null, null, null), '4 1 19250 10 4813', 'no filter: 4 completed, 1 cancelled not counted, 19.250 DT, 10 items, average rounded half up');

-- Date filters (Africa/Tunis business dates, end date included)
select pg_temp.expect_eq(pg_temp.nums('2026-12-09', '2026-12-09', null, null, null), '3,2,1', 'one day: 00:30 and 23:30 Tunis included, 00:30 next day excluded');
select pg_temp.expect_eq(pg_temp.summary('2026-12-09', '2026-12-09', null, null, null), '2 1 7250 4 3625', 'one day summary excludes the cancelled sale');
select pg_temp.expect_eq(pg_temp.nums('2026-12-10', '2026-12-10', null, null, null), '5,4', 'next day starts at 00:00 Tunis (23:00 UTC)');
select pg_temp.expect_eq(pg_temp.nums('2026-12-09', '2026-12-10', null, null, null), '5,4,3,2,1', 'range includes the whole end date');
select pg_temp.expect_eq(pg_temp.nums('2026-12-10', null, null, null, null), '5,4', 'start date only');
select pg_temp.expect_eq(pg_temp.nums(null, '2026-12-09', null, null, null), '3,2,1', 'end date only');
select pg_temp.expect_eq(pg_temp.nums('2026-12-11', '2026-12-31', null, null, null), '', 'range without sales');
select pg_temp.expect_eq(pg_temp.summary('2026-12-11', '2026-12-31', null, null, null), '0 0 0 0 0', 'zero summary without sales');
select pg_temp.expect_error($$select * from filtered_sales('2026-12-10', '2026-12-09')$$, 'start after end refused');
select pg_temp.expect_error($$select sales_history_summary('2026-12-10', '2026-12-09')$$, 'summary: start after end refused');

-- Status filter
select pg_temp.expect_eq(pg_temp.nums(null, null, 'validated', null, null), '5,4,2,1', 'completed sales only');
select pg_temp.expect_eq(pg_temp.nums(null, null, 'cancelled', null, null), '3', 'cancelled sales stay visible');
select pg_temp.expect_eq(pg_temp.summary(null, null, 'cancelled', null, null), '0 1 0 0 0', 'cancelled filter: no revenue, no items');
select pg_temp.expect_eq(pg_temp.summary(null, null, 'validated', null, null), '4 0 19250 10 4813', 'completed filter summary');
select pg_temp.expect_error($$select * from filtered_sales(null, null, 'open')$$, 'unknown status refused');

-- Sale number
select pg_temp.expect_eq(pg_temp.nums(null, null, null, 4, null), '4', 'search by sale number');
select pg_temp.expect_eq(pg_temp.nums(null, null, null, 99, null), '', 'unknown sale number: no result');
select pg_temp.expect_eq(pg_temp.summary(null, null, null, 99, null), '0 0 0 0 0', 'unknown sale number: zero summary');
select pg_temp.expect_eq(pg_temp.nums(null, null, null, 3, null), '3', 'a cancelled sale is found by number');
select pg_temp.expect_error($$select * from filtered_sales(null, null, null, 0)$$, 'sale number 0 refused');

-- Product filter (whole sales that contain the product)
select pg_temp.expect_eq(pg_temp.nums(null, null, null, null, 'a0000000-0000-0000-0000-000000000001'), '5,3,1', 'sales containing Express, cancelled included');
select pg_temp.expect_eq(pg_temp.summary(null, null, null, null, 'a0000000-0000-0000-0000-000000000001'), '2 1 9000 5 4500 3 4500', 'product summary: whole completed sales, plus the product''s own quantity and revenue');
select pg_temp.expect_eq(pg_temp.nums(null, null, null, null, 'a0000000-0000-0000-0000-000000000003'), '4,2', 'deactivated and renamed product still filters its sales');
select pg_temp.expect_eq(pg_temp.summary(null, null, null, null, 'a0000000-0000-0000-0000-000000000003'), '2 0 10250 5 5125 4 8000', 'deactivated product: historical price 2.000 DT used, not the new 2.500 DT');
select pg_temp.expect_eq(pg_temp.nums(null, null, null, null, 'a0000000-0000-0000-0000-000000000004'), '', 'product never sold: no result');
select pg_temp.expect_eq((select string_agg(product_name_snapshot || ' ' || unit_price_millimes, ',' order by product_name_snapshot) from sale_items where product_id = 'a0000000-0000-0000-0000-000000000003'), 'Ancien sirop 2000,Ancien sirop 2000', 'historical name and price kept on the sale lines');

-- Products for the filter
select pg_temp.expect_eq((select string_agg(name || ':' || is_active || ':' || array_to_string(sold_names, '|'), ', ') from history_products()), 'Citronnade:true:Citronnade, Express:true:Express, Sirop menthe:false:Ancien sirop', 'filter products: sold ones only, deactivated included, with the names they were sold under');

-- Combined filters
select pg_temp.expect_eq(pg_temp.nums('2026-12-09', '2026-12-09', 'validated', null, 'a0000000-0000-0000-0000-000000000001'), '1', 'date + status + product');
select pg_temp.expect_eq(pg_temp.summary('2026-12-09', '2026-12-09', 'validated', null, 'a0000000-0000-0000-0000-000000000001'), '1 0 3000 2 3000 2 3000', 'combined summary');
select pg_temp.expect_eq(pg_temp.nums('2026-12-10', '2026-12-10', null, 5, 'a0000000-0000-0000-0000-000000000002'), '5', 'date + number + product');
select pg_temp.expect_eq(pg_temp.nums('2026-12-09', '2026-12-09', null, 5, null), '', 'number outside the date range: no result');
select pg_temp.expect_eq(pg_temp.nums('2026-12-10', '2026-12-10', 'cancelled', null, null), '', 'no cancelled sale that day');

-- Reading never changes the sales
select pg_temp.expect_eq((select count(*) || ' ' || sum(total_millimes) from sales), '5 20750', 'sales unchanged after all filters');

-- Closed day: still in the history, still protected
select close_day('2026-12-09');
select pg_temp.expect_eq(pg_temp.nums('2026-12-09', '2026-12-09', null, null, null), '3,2,1', 'closed day still listed');
select pg_temp.expect_error($$select cancel_sale('a1000000-0000-0000-0000-000000000002')$$, 'sale of a closed day cannot be cancelled');
select pg_temp.expect_error($$update sales set status = 'cancelled', cancelled_at = now() where id = 'a1000000-0000-0000-0000-000000000002'$$, 'owner cannot update a sale directly');
select pg_temp.expect_error($$delete from sales where id = 'a1000000-0000-0000-0000-000000000002'$$, 'owner cannot delete a sale');

-- Owner isolation
select set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', false);
select pg_temp.expect_eq(pg_temp.nums(null, null, null, null, null), '', 'other owner sees none of the sales');
select pg_temp.expect_eq(pg_temp.nums(null, null, null, 1, null), '', 'other owner cannot find a sale by number');
select pg_temp.expect_eq(pg_temp.nums(null, null, null, null, 'a0000000-0000-0000-0000-000000000001'), '', 'other owner cannot filter by the owner''s product');
select pg_temp.expect_eq(pg_temp.summary(null, null, null, null, null), '0 0 0 0 0', 'other owner summary is empty');
select pg_temp.expect_eq((select count(*) from history_products())::int, 0, 'other owner sees no history product');

set role anon;
select pg_temp.expect_error($$select * from filtered_sales()$$, 'anon cannot list sales');
select pg_temp.expect_error($$select sales_history_summary()$$, 'anon cannot read the summary');
select pg_temp.expect_error($$select * from history_products()$$, 'anon cannot list history products');

-- Not signed in
set role authenticated;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.expect_error($$select * from filtered_sales()$$, 'not signed in refused');

-- Large history: 20 000 sales over 2025 for the owner (inserted directly as administrator)
reset role;
insert into sales (id, owner_id, sale_number, device_id, sold_at, business_date, total_millimes, item_count, status, cancelled_at)
select gen_random_uuid(), 'dddddddd-dddd-dddd-dddd-dddddddddddd', 1000 + g, 'bulk',
       ts, (ts at time zone 'Africa/Tunis')::date,
       1500 * (1 + g % 3), 1 + g % 3,
       case when g % 10 = 0 then 'cancelled' else 'validated' end,
       case when g % 10 = 0 then ts else null end
from generate_series(1, 20000) g,
     lateral (select timestamptz '2025-01-01 08:00+01' + (g * interval '26 minutes')) t(ts);
insert into sale_items (id, owner_id, sale_id, product_id, product_name_snapshot, unit_price_millimes, quantity, subtotal_millimes)
select gen_random_uuid(), owner_id, id, 'a0000000-0000-0000-0000-000000000001', 'Express', 1500, item_count, total_millimes
from sales where device_id = 'bulk';
analyze sales;
analyze sale_items;

set role authenticated;
select set_config('request.jwt.claim.sub', 'dddddddd-dddd-dddd-dddd-dddddddddddd', false);
create temp table timing (label text, ms numeric);
grant all on timing to authenticated;
do $$
declare t0 timestamptz; n int;
begin
  t0 := clock_timestamp();
  select count(*) into n from (select * from filtered_sales('2025-03-01', '2025-03-31', 'validated', null, 'a0000000-0000-0000-0000-000000000001') order by sold_at desc, sale_number desc limit 50) x;
  insert into timing values ('page', extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  perform sales_history_summary('2025-01-01', '2025-12-31', null, null, null);
  insert into timing values ('summary', extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  perform * from filtered_sales(null, null, null, 15000, null);
  insert into timing values ('number', extract(epoch from clock_timestamp() - t0) * 1000);
end $$;
select pg_temp.expect_eq((select count(*) from (select * from filtered_sales('2025-03-01', '2025-03-31', 'validated', null, 'a0000000-0000-0000-0000-000000000001') order by sold_at desc limit 50) x)::int, 50, 'large history: one page of 50');
select pg_temp.expect_eq(
  (select sales_history_summary('2025-01-01', '2025-12-31', null, null, null)::text),
  (select jsonb_build_object('completed', count(*) filter (where status = 'validated'), 'cancelled', count(*) filter (where status = 'cancelled'),
          'revenue', coalesce(sum(total_millimes) filter (where status = 'validated'), 0)::bigint, 'items', coalesce(sum(item_count) filter (where status = 'validated'), 0)::bigint,
          'average', ((sum(total_millimes) filter (where status = 'validated'))::bigint * 2 + count(*) filter (where status = 'validated')) / (count(*) filter (where status = 'validated') * 2),
          'product', null)::text
   from sales where business_date between '2025-01-01' and '2025-12-31'),
  'large history: summary equals a direct count of the year');
select pg_temp.expect_eq(pg_temp.nums(null, null, null, 15000, null), '15000', 'large history: search by number');
select pg_temp.expect_eq((select bool_and(ms < 3000) from timing), true, 'large history: page, year summary and number search each under 3 s (PGlite)');
\o
\echo 'HISTORY TESTS PASSED'
