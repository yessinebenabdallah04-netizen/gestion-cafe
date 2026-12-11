-- Statistics tests (Phase 7). Run with npm run test:db.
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
  ('99999999-9999-9999-9999-999999999999', 'stats-owner@example.test'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'stats-other@example.test');

set role authenticated;
select set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);

insert into products (id, category_id, name, price_millimes)
select 'e0000000-0000-0000-0000-000000000001', id, 'Express', 1500 from categories where name = 'Café';
insert into products (id, category_id, name, price_millimes)
select 'e0000000-0000-0000-0000-000000000002', id, 'Citronnade', 2250 from categories where name = 'Jus';
insert into products (id, category_id, name, price_millimes)
select 'e0000000-0000-0000-0000-000000000003', id, 'Thé menthe', 1200 from categories where name = 'Thé';
insert into products (id, category_id, name, price_millimes, is_active)
select 'e0000000-0000-0000-0000-000000000004', id, 'Ancien sirop', 1000, false from categories where name = 'Autre';

-- 2026-12-09 (Tunis 13:00): 4 Express = 6.000 DT
select record_sale('{"id":"e1000000-0000-0000-0000-000000000004","sold_at":"2026-12-09T12:00:00Z","items":[{"product_id":"e0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":4}]}');
-- 2026-12-10 (Tunis 09:15): 2 Express + 1 Citronnade = 5.250 DT
select record_sale('{"id":"e1000000-0000-0000-0000-000000000001","sold_at":"2026-12-10T08:15:00Z","items":[
  {"product_id":"e0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":2},
  {"product_id":"e0000000-0000-0000-0000-000000000002","product_name":"Citronnade","unit_price_millimes":2250,"quantity":1}]}');
-- 2026-12-10 (Tunis 11:30): 1 Express = 1.500 DT, then cancelled
select record_sale('{"id":"e1000000-0000-0000-0000-000000000002","sold_at":"2026-12-10T10:30:00Z","items":[{"product_id":"e0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1500,"quantity":1}]}');
select cancel_sale('e1000000-0000-0000-0000-000000000002', 'Erreur');
-- 23:30 UTC on 2026-12-10 is 00:30 on 2026-12-11 in Tunis: 2 Citronnade = 4.500 DT
select record_sale('{"id":"e1000000-0000-0000-0000-000000000003","sold_at":"2026-12-10T23:30:00Z","items":[{"product_id":"e0000000-0000-0000-0000-000000000002","product_name":"Citronnade","unit_price_millimes":2250,"quantity":2}]}');

-- One day, compared with the day before
create temp table r_day as select stats_report('2026-12-11', '2026-12-11') as r;
select pg_temp.expect_eq((select (r -> 'totals' ->> 'revenue')::bigint from r_day), 4500::bigint, 'day revenue uses the Africa/Tunis business date (sale at 23:30 UTC counts on the next day)');
select pg_temp.expect_eq((select (r -> 'totals' ->> 'sales')::int from r_day), 1, 'day sales count');
select pg_temp.expect_eq((select (r -> 'totals' ->> 'items')::int from r_day), 2, 'day items sold');
select pg_temp.expect_eq((select r -> 'previous' ->> 'from' from r_day), '2026-12-10', 'previous period of one day is the day before');
select pg_temp.expect_eq((select (r -> 'previous' ->> 'revenue')::bigint from r_day), 5250::bigint, 'previous day revenue excludes the cancelled sale');
select pg_temp.expect_eq((select (r -> 'previous' ->> 'cancelled')::int from r_day), 1, 'previous day counts its cancelled sale separately');
select pg_temp.expect_eq((select jsonb_array_length(r -> 'days') from r_day), 1, 'one row per day');
select pg_temp.expect_eq((select jsonb_array_length(r -> 'hours') from r_day), 24, '24 hourly rows');
select pg_temp.expect_eq((select (r -> 'hours' -> 0 ->> 'revenue')::bigint from r_day), 4500::bigint, 'hours are Africa/Tunis hours (00:30 is hour 0)');

-- Two days
create temp table r_two as select stats_report('2026-12-10', '2026-12-11') as r;
select pg_temp.expect_eq((select (r -> 'totals' ->> 'revenue')::bigint from r_two), 9750::bigint, 'period revenue: validated sales only, integer millimes');
select pg_temp.expect_eq((select (r -> 'totals' ->> 'sales')::int from r_two), 2, 'period sales count excludes the cancelled sale');
select pg_temp.expect_eq((select (r -> 'totals' ->> 'items')::int from r_two), 5, 'period items exclude the cancelled sale');
select pg_temp.expect_eq((select (r -> 'totals' ->> 'cancelled')::int from r_two), 1, 'period cancelled count');
select pg_temp.expect_eq((select r -> 'previous' ->> 'from' || ' ' || (r -> 'previous' ->> 'to') from r_two), '2026-12-08 2026-12-09', 'previous period has the same length');
select pg_temp.expect_eq((select (r -> 'previous' ->> 'revenue')::bigint from r_two), 6000::bigint, 'previous period revenue');
select pg_temp.expect_eq((select string_agg((d ->> 'date') || '=' || (d ->> 'revenue') || '/' || (d ->> 'cancelled'), ' ') from r_two, jsonb_array_elements(r -> 'days') d), '2026-12-10=5250/1 2026-12-11=4500/0', 'daily rows with revenue and cancelled count');
select pg_temp.expect_eq((select (r -> 'hours' -> 9 ->> 'revenue')::bigint from r_two), 5250::bigint, 'hour 9 revenue');
select pg_temp.expect_eq((select (r -> 'hours' -> 11 ->> 'sales')::int from r_two), 0, 'cancelled sale not counted in its hour');
select pg_temp.expect_eq((select sum((d ->> 'revenue')::bigint) from r_two, jsonb_array_elements(r -> 'days') d), 9750::numeric, 'daily revenue adds up to the period total');

-- Products
select pg_temp.expect_eq((select p ->> 'name' from r_two, jsonb_array_elements(r -> 'products') p limit 1), 'Citronnade', 'best seller first (largest quantity)');
select pg_temp.expect_eq((select (p ->> 'quantity') || ' ' || (p ->> 'revenue') || ' ' || (p ->> 'share_bp') from r_two, jsonb_array_elements(r -> 'products') p where p ->> 'name' = 'Express'), '2 3000 3077', 'Express: quantity without the cancelled sale, revenue, share 30.77 %');
select pg_temp.expect_eq((select (p ->> 'quantity') || ' ' || (p ->> 'revenue') || ' ' || (p ->> 'share_bp') from r_two, jsonb_array_elements(r -> 'products') p where p ->> 'name' = 'Citronnade'), '3 6750 6923', 'Citronnade: quantity, revenue, share 69.23 %');
select pg_temp.expect_eq((select (p ->> 'quantity') || ' ' || (p ->> 'revenue') || ' ' || (p ->> 'share_bp') from r_two, jsonb_array_elements(r -> 'products') p where p ->> 'name' = 'Thé menthe'), '0 0 0', 'active product without sales listed with zeros');
select pg_temp.expect_eq((select count(*) from r_two, jsonb_array_elements(r -> 'products') p where p ->> 'name' = 'Ancien sirop')::int, 0, 'inactive product without sales not listed');
select pg_temp.expect_eq((select sum((p ->> 'revenue')::bigint) from r_two, jsonb_array_elements(r -> 'products') p), 9750::numeric, 'product revenue adds up to the period total');

-- Categories
select pg_temp.expect_eq((select jsonb_array_length(r -> 'categories') from r_two), 6, 'every category listed, even without sales');
select pg_temp.expect_eq((select c ->> 'name' from r_two, jsonb_array_elements(r -> 'categories') c limit 1), 'Jus', 'category with the most revenue first');
select pg_temp.expect_eq((select (c ->> 'quantity') || ' ' || (c ->> 'revenue') || ' ' || (c ->> 'share_bp') from r_two, jsonb_array_elements(r -> 'categories') c where c ->> 'name' = 'Café'), '2 3000 3077', 'Café: quantity, revenue and share');
select pg_temp.expect_eq((select (c ->> 'revenue') || ' ' || (c ->> 'share_bp') from r_two, jsonb_array_elements(r -> 'categories') c where c ->> 'name' = 'Eau'), '0 0', 'category without sales at zero');
select pg_temp.expect_eq((select sum((c ->> 'revenue')::bigint) from r_two, jsonb_array_elements(r -> 'categories') c), 9750::numeric, 'category revenue adds up to the period total');

-- Shares are rounded half up in basis points: 1/3 = 33.33 %, 2/3 = 66.67 %
select record_sale('{"id":"e1000000-0000-0000-0000-000000000005","sold_at":"2026-12-08T09:00:00Z","items":[
  {"product_id":"e0000000-0000-0000-0000-000000000001","product_name":"Express","unit_price_millimes":1000,"quantity":1},
  {"product_id":"e0000000-0000-0000-0000-000000000003","product_name":"Thé menthe","unit_price_millimes":1000,"quantity":2}]}');
select pg_temp.expect_eq((select string_agg(p ->> 'share_bp', ' ' order by p ->> 'name') from jsonb_array_elements(stats_report('2026-12-08', '2026-12-08') -> 'products') p where (p ->> 'quantity')::int > 0), '3333 6667', 'shares rounded half up in basis points');

-- Explicit comparison period (e.g. same days of the previous month)
select pg_temp.expect_eq((select (stats_report('2026-12-11', '2026-12-11', '2026-12-09', '2026-12-09') -> 'previous' ->> 'revenue')::bigint), 6000::bigint, 'explicit comparison period used for previous totals');
select pg_temp.expect_error($$select stats_report('2026-12-11', '2026-12-11', '2026-12-09', null)$$, 'half-given comparison period refused');
select pg_temp.expect_error($$select stats_report('2026-12-11', '2026-12-11', '2026-12-09', '2026-12-01')$$, 'comparison period with start after end refused');

-- Period checks
select pg_temp.expect_error($$select stats_report('2026-12-11', '2026-12-10')$$, 'start after end refused');
select pg_temp.expect_error($$select stats_report('2025-12-10', '2026-12-11')$$, 'period longer than 366 days refused');
select pg_temp.expect_error($$select stats_report(null, '2026-12-11')$$, 'missing date refused');
select pg_temp.expect_eq((select jsonb_array_length(stats_report('2025-12-11', '2026-12-11') -> 'days')), 366, 'a 366-day period is accepted, one row per day');
select pg_temp.expect_eq((select (stats_report('2026-01-01', '2026-01-31') -> 'totals' ->> 'revenue')::bigint), 0::bigint, 'a period without sales is at zero');

-- Owner isolation
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
create temp table r_other as select stats_report('2026-12-08', '2026-12-11') as r;
select pg_temp.expect_eq((select (r -> 'totals' ->> 'revenue')::bigint from r_other), 0::bigint, 'other owner sees none of the owner''s revenue');
select pg_temp.expect_eq((select (r -> 'previous' ->> 'revenue')::bigint + (r -> 'totals' ->> 'cancelled')::bigint from r_other), 0::bigint, 'other owner sees no previous revenue nor cancelled sales');
select pg_temp.expect_eq((select jsonb_array_length(r -> 'products') from r_other), 0, 'other owner sees none of the owner''s products');
select pg_temp.expect_eq((select sum((c ->> 'revenue')::bigint) from r_other, jsonb_array_elements(r -> 'categories') c), 0::numeric, 'other owner categories at zero');
select pg_temp.expect_eq((select sum(revenue_millimes) from category_stats('2026-12-08', '2026-12-11')), 0::numeric, 'category_stats isolated by owner');
select pg_temp.expect_eq((select sum(revenue_millimes) from hourly_summary('2026-12-08', '2026-12-11')), 0::numeric, 'hourly_summary isolated by owner');

-- Not signed in
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.expect_error($$select stats_report('2026-12-10', '2026-12-11')$$, 'stats refused without a signed-in owner');
set role anon;
select pg_temp.expect_error($$select stats_report('2026-12-10', '2026-12-11')$$, 'anon cannot execute stats_report');
select pg_temp.expect_error($$select * from category_stats('2026-12-10', '2026-12-11')$$, 'anon cannot execute category_stats');
reset role;
\o
\echo 'STATS TESTS PASSED'
