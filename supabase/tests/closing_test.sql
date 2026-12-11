-- Daily closing tests (owner's Phase 8). Run with npm run test:db.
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
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'closing-owner@example.test'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'closing-other@example.test');

set role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', false);
update profiles set cafe_name = 'Café des Tests' where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

insert into products (id, category_id, name, price_millimes)
select 'b0000000-0000-0000-0000-000000000001', id, 'Express', 1500 from categories where name = 'Café';
insert into products (id, category_id, name, price_millimes)
select 'b0000000-0000-0000-0000-000000000002', id, 'Citronnade', 2250 from categories where name = 'Jus';
insert into products (id, category_id, name, price_millimes)
select 'b0000000-0000-0000-0000-000000000003', id, 'Thé menthe', 1200 from categories where name = 'Thé';

-- 23:30 UTC on 8 Dec is 00:30 on 9 Dec in Tunis: belongs to 9 Dec (4.500 DT)
select record_sale('{"id":"b1000000-0000-0000-0000-000000000001","sold_at":"2026-12-08T23:30:00Z","items":[{"product_id":"b0000000-0000-0000-0000-000000000002","product_name":"Citronnade","unit_price_millimes":2250,"quantity":2}]}');
-- 9 Dec 09:00 Tunis: 2 Express + 1 Citronnade (5.250 DT)
select record_sale('{"id":"b1000000-0000-0000-0000-000000000002","sold_at":"2026-12-09T08:00:00Z","items":[
  {"product_id":"b0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":2},
  {"product_id":"b0000000-0000-0000-0000-000000000002","product_name":"Citronnade","unit_price_millimes":2250,"quantity":1}]}');
-- 9 Dec: 1 Express, cancelled
select record_sale('{"id":"b1000000-0000-0000-0000-000000000003","sold_at":"2026-12-09T10:00:00Z","items":[{"product_id":"b0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":1}]}');
select cancel_sale('b1000000-0000-0000-0000-000000000003', 'Erreur');
-- 23:30 UTC on 9 Dec is 00:30 on 10 Dec in Tunis: NOT part of 9 Dec (3.000 DT)
select record_sale('{"id":"b1000000-0000-0000-0000-000000000004","sold_at":"2026-12-09T23:30:00Z","items":[{"product_id":"b0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":2}]}');

-- The owner reviewed other figures: refused, nothing stored
select pg_temp.expect_error($$select close_day('2026-12-09', 1, 5250, 1)$$, 'closing refused when the reviewed figures no longer match');
select pg_temp.expect_error($$select close_day('2026-12-09', 2, 9750, 0)$$, 'closing refused when the cancelled count does not match');
select pg_temp.expect_eq((select count(*) from daily_closures)::int, 0, 'refused closing stored nothing');
select pg_temp.expect_error($$select close_day('2099-01-01', 0, 0, 0)$$, 'closing a future date refused');
select pg_temp.expect_error($$select close_day(null)$$, 'closing without a date refused');

-- Closing with the reviewed figures
select close_day('2026-12-09', 2, 9750, 1);
create temp table c as select * from daily_closures where business_date = '2026-12-09';
select pg_temp.expect_eq((select total_revenue_millimes from c), 9750::bigint, 'revenue: validated sales of the Tunis day only (00:30 included, cancelled excluded)');
select pg_temp.expect_eq((select total_transactions from c), 2, 'completed sales count');
select pg_temp.expect_eq((select cancelled_transactions from c), 1, 'cancelled sales count');
select pg_temp.expect_eq((select total_products_sold from c), 5, 'items sold exclude the cancelled sale');
select pg_temp.expect_eq((select average_sale_millimes from c), 4875::bigint, 'average sale in integer millimes, rounded half up');
select pg_temp.expect_eq((select snapshot ->> 'cafe_name' from c), 'Café des Tests', 'café name kept in the snapshot');
select pg_temp.expect_eq((select (snapshot -> 'totals' ->> 'revenue')::bigint from c), 9750::bigint, 'snapshot totals match the closing');
select pg_temp.expect_eq((select string_agg((p ->> 'name') || ':' || (p ->> 'quantity') || ':' || (p ->> 'revenue') || ':' || (p ->> 'share_bp'), ' ') from c, jsonb_array_elements(snapshot -> 'products') p), 'Citronnade:3:6750:6923 Express:2:3000:3077 Thé menthe:0:0:0', 'products in the snapshot: best seller first, zero-sale product included, shares');
select pg_temp.expect_eq((select jsonb_array_length(snapshot -> 'categories') from c), 6, 'every category in the snapshot');
select pg_temp.expect_eq((select (cat ->> 'revenue')::bigint from c, jsonb_array_elements(snapshot -> 'categories') cat where cat ->> 'name' = 'Jus'), 6750::bigint, 'category revenue in the snapshot');
select pg_temp.expect_eq((select jsonb_array_length(report) from c), 3, 'per-product report kept');
select pg_temp.expect_eq((select length(integrity_sha256) from c), 64, 'integrity fingerprint stored');
select pg_temp.expect_eq((select closure_intact(c) from daily_closures c where business_date = '2026-12-09'), true, 'closing verified intact');

-- No duplicate closing
select pg_temp.expect_error($$select close_day('2026-12-09', 2, 9750, 1)$$, 'second closing of the same day refused');
select pg_temp.expect_error($$select close_day('2026-12-09')$$, 'second closing refused also without reviewed figures');
select pg_temp.expect_eq((select count(*) from daily_closures where business_date = '2026-12-09')::int, 1, 'still exactly one closing for the day');

-- The closed day is frozen
select pg_temp.expect_error($$select record_sale('{"id":"b1000000-0000-0000-0000-0000000000e1","sold_at":"2026-12-09T12:00:00Z","items":[{"product_id":"b0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":1}]}')$$, 'new sale on a closed day refused');
select pg_temp.expect_error($$select cancel_sale('b1000000-0000-0000-0000-000000000002')$$, 'cancelling a sale of a closed day refused');
select pg_temp.expect_eq((select status from sales where id = 'b1000000-0000-0000-0000-000000000002'), 'validated', 'sale of the closed day unchanged');
select pg_temp.expect_error($$update daily_closures set total_revenue_millimes = 1$$, 'owner cannot update a closing');
select pg_temp.expect_error($$delete from daily_closures$$, 'owner cannot delete a closing');
select pg_temp.expect_error($$insert into daily_closures (business_date, total_revenue_millimes, total_products_sold, total_transactions) values ('2026-12-01', 1, 1, 1)$$, 'owner cannot insert a closing directly');

-- Snapshot does not follow later product changes
update products set name = 'Express serré', price_millimes = 1800 where id = 'b0000000-0000-0000-0000-000000000001';
select pg_temp.expect_eq((select p ->> 'name' from daily_closures c, jsonb_array_elements(c.snapshot -> 'products') p where p ->> 'id' = 'b0000000-0000-0000-0000-000000000001'), 'Express', 'snapshot keeps the product name of the closing');
select pg_temp.expect_eq((select closure_intact(c) from daily_closures c where business_date = '2026-12-09'), true, 'closing still intact after product edits');

-- Other days are independent
select pg_temp.expect_eq((select (stats_report('2026-12-10', '2026-12-10') -> 'totals' ->> 'revenue')::bigint), 3000::bigint, 'next Tunis day untouched (00:30 sale)');
select record_sale('{"id":"b1000000-0000-0000-0000-000000000005","sold_at":"2026-12-10T09:00:00Z","items":[{"product_id":"b0000000-0000-0000-0000-000000000003","product_name":"Thé menthe","unit_price_millimes":1200,"quantity":1}]}');
select pg_temp.expect_eq((select count(*) from sales where business_date = '2026-12-10')::int, 2, 'sales still accepted on an open day');
select close_day('2026-12-07', 0, 0, 0);
select pg_temp.expect_eq((select total_revenue_millimes || ' ' || total_transactions || ' ' || average_sale_millimes from daily_closures where business_date = '2026-12-07'), '0 0 0', 'a day without sales can be closed at zero');

-- Owner isolation
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-cccccccccccc', false);
select pg_temp.expect_eq((select count(*) from daily_closures)::int, 0, 'other owner sees no closing');
select close_day('2026-12-09');
select pg_temp.expect_eq((select total_revenue_millimes || ' ' || total_transactions || ' ' || cancelled_transactions from daily_closures), '0 0 0', 'other owner closes their own day without the owner''s sales');
select pg_temp.expect_eq((select jsonb_array_length(snapshot -> 'products') from daily_closures), 0, 'other owner snapshot has none of the owner''s products');
select pg_temp.expect_eq((select snapshot -> 'cafe_name' from daily_closures), 'null'::jsonb, 'other owner snapshot has no café name of the owner');

set role anon;
select pg_temp.expect_error($$select count(*) from daily_closures$$, 'anon cannot read closings');
select pg_temp.expect_error($$select close_day('2026-12-08')$$, 'anon cannot close a day');

-- Administrator side: changes are refused, and detected if forced
reset role;
select pg_temp.expect_error($$update daily_closures set total_revenue_millimes = 1 where business_date = '2026-12-09' and owner_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'$$, 'even an administrator cannot update a closing');
select pg_temp.expect_error($$delete from daily_closures where owner_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'$$, 'even an administrator cannot delete a closing by accident');
select pg_temp.expect_error($$insert into sales (id, owner_id, sale_number, sold_at, business_date, total_millimes, item_count) values (gen_random_uuid(), 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 99, '2026-12-09T12:00:00Z', '2026-12-09', 1000, 1)$$, 'direct SQL insert of a sale on a closed day refused');
alter table daily_closures disable trigger daily_closures_guard;
update daily_closures set total_revenue_millimes = 1 where business_date = '2026-12-09' and owner_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
alter table daily_closures enable trigger daily_closures_guard;
select pg_temp.expect_eq((select closure_intact(c) from daily_closures c where business_date = '2026-12-09' and owner_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), false, 'a forced change is detected by the integrity check');
select pg_temp.expect_eq((select closure_intact(c) from daily_closures c where business_date = '2026-12-07'), true, 'untouched closings stay intact');

-- Explicit administrator cleanup and account deletion
select set_config('cafemanager.allow_closure_delete', 'on', false);
delete from daily_closures where owner_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' and business_date = '2026-12-07';
select set_config('cafemanager.allow_closure_delete', '', false);
select pg_temp.expect_eq((select count(*) from daily_closures where owner_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')::int, 1, 'administrator cleanup works only with the explicit setting');
delete from auth.users where id = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
select pg_temp.expect_eq((select count(*) from daily_closures where owner_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc')::int, 0, 'deleting an owner account removes their closings');
\o
\echo 'CLOSING TESTS PASSED'
