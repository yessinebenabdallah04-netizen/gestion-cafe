-- Business-rule tests for the CaféManager schema. Run with scripts/test-db.sh.
\set ON_ERROR_STOP on
\set QUIET on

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

grant execute on all functions in schema pg_temp to authenticated;

-- Two owners
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'other@example.test');

select pg_temp.expect_eq((select count(*) from categories where owner_id = '11111111-1111-1111-1111-111111111111')::int, 6, 'default categories created for a new owner');
select pg_temp.expect_eq((select count(*) from profiles)::int, 2, 'profile created for each owner');

-- Act as owner 1
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

insert into products (id, category_id, name, price_millimes)
select 'aaaaaaaa-0000-0000-0000-000000000001', id, 'Café Direct', 1500 from categories where name = 'Café';
insert into products (id, category_id, name, price_millimes)
select 'aaaaaaaa-0000-0000-0000-000000000002', id, 'Boisson', 2000 from categories where name = 'Boisson gazeuse';
insert into products (id, category_id, name, price_millimes)
select 'aaaaaaaa-0000-0000-0000-000000000003', id, 'Thé vert', 1200 from categories where name = 'Thé';

select pg_temp.expect_error($$insert into products (category_id, name, price_millimes) select id, 'Gratuit', 0 from categories limit 1$$, 'zero price refused');
select pg_temp.expect_error($$insert into products (category_id, name, price_millimes) select id, 'Neg', -100 from categories limit 1$$, 'negative price refused');
select pg_temp.expect_error($$insert into products (category_id, name, price_millimes) select id, 'café direct', 1000 from categories limit 1$$, 'duplicate product name refused (case-insensitive)');
select pg_temp.expect_error($$insert into sales (id, owner_id, sale_number, sold_at, business_date, total_millimes, item_count) values (gen_random_uuid(), auth.uid(), 99, now(), current_date, 100, 1)$$, 'direct insert into sales refused');

-- Acceptance criteria: 3 coffees at 1.500 = 4.500, 2 drinks at 2.000 = 4.000, total 8.500
select record_sale('{"id":"bbbbbbbb-0000-0000-0000-000000000001","sold_at":"2026-12-10T09:00:00Z","items":[{"id":"cccccccc-0000-0000-0000-000000000001","product_id":"aaaaaaaa-0000-0000-0000-000000000001","product_name":"Café Direct","unit_price_millimes":1500,"quantity":3}]}');
select record_sale('{"id":"bbbbbbbb-0000-0000-0000-000000000002","sold_at":"2026-12-10T10:00:00Z","items":[{"id":"cccccccc-0000-0000-0000-000000000002","product_id":"aaaaaaaa-0000-0000-0000-000000000002","product_name":"Boisson","unit_price_millimes":2000,"quantity":2}]}');

select pg_temp.expect_eq((select total_millimes from sales where id = 'bbbbbbbb-0000-0000-0000-000000000001'), 4500::bigint, '3 coffees = 4.500 DT');
select pg_temp.expect_eq((select total_millimes from sales where id = 'bbbbbbbb-0000-0000-0000-000000000002'), 4000::bigint, '2 drinks = 4.000 DT');
select pg_temp.expect_eq((select revenue_millimes from daily_summary('2026-12-10', '2026-12-10')), 8500::bigint, 'daily revenue = 8.500 DT');
select pg_temp.expect_eq((select string_agg(sale_number::text, ',' order by sale_number) from sales), '1,2', 'sale numbers are sequential');

-- Idempotent sync: same sale id sent again creates nothing
select record_sale('{"id":"bbbbbbbb-0000-0000-0000-000000000001","sold_at":"2026-12-10T09:00:00Z","items":[{"id":"cccccccc-0000-0000-0000-000000000001","product_id":"aaaaaaaa-0000-0000-0000-000000000001","product_name":"Café Direct","unit_price_millimes":1500,"quantity":3}]}');
select pg_temp.expect_eq((select count(*) from sales)::int, 2, 'retrying a synced sale does not duplicate it');
select pg_temp.expect_eq((select count(*) from sale_items)::int, 2, 'retrying a synced sale does not duplicate its items');

-- Business date uses Africa/Tunis: 23:30 UTC on 10 Dec is 11 Dec in Tunis
select record_sale('{"id":"bbbbbbbb-0000-0000-0000-000000000003","sold_at":"2026-12-10T23:30:00Z","items":[{"product_id":"aaaaaaaa-0000-0000-0000-000000000001","product_name":"Café Direct","unit_price_millimes":1500,"quantity":1}]}');
select pg_temp.expect_eq((select business_date from sales where id = 'bbbbbbbb-0000-0000-0000-000000000003'), '2026-12-11'::date, 'business date follows Africa/Tunis');

-- Price change keeps history
update products set price_millimes = 1800 where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.expect_eq((select unit_price_millimes from sale_items where id = 'cccccccc-0000-0000-0000-000000000001'), 1500::bigint, 'old sale keeps 1.500 DT after price change');
select pg_temp.expect_eq((select revenue_millimes from daily_summary('2026-12-10', '2026-12-10')), 8500::bigint, 'revenue unchanged after price change');

-- Product stats: zero-sale product appears; shares in basis points
select pg_temp.expect_eq((select quantity_sold from product_stats('2026-12-10', '2026-12-10') where product_name = 'Thé vert'), 0::bigint, 'never-sold product shows 0 quantity');
select pg_temp.expect_eq((select revenue_millimes from product_stats('2026-12-10', '2026-12-10') where product_name = 'Thé vert'), 0::bigint, 'never-sold product shows 0 DT');
select pg_temp.expect_eq((select share_bp from product_stats('2026-12-10', '2026-12-10') where product_name = 'Café Direct'), 5294, 'coffee share = 52.94 %');
select pg_temp.expect_eq((select product_name from product_stats('2026-12-10', '2026-12-10') limit 1), 'Café Direct', 'best seller first');

-- Invalid sales
select pg_temp.expect_error($$select record_sale('{"id":"bbbbbbbb-0000-0000-0000-0000000000f1","items":[]}')$$, 'sale without items refused');
select pg_temp.expect_error($$select record_sale('{"id":"bbbbbbbb-0000-0000-0000-0000000000f2","items":[{"product_id":"aaaaaaaa-0000-0000-0000-000000000001","product_name":"x","unit_price_millimes":1500,"quantity":0}]}')$$, 'zero quantity refused');

-- Cancellation: excluded from revenue and quantities, still visible
select cancel_sale('bbbbbbbb-0000-0000-0000-000000000002', 'Erreur de saisie');
select cancel_sale('bbbbbbbb-0000-0000-0000-000000000002');
select pg_temp.expect_eq((select revenue_millimes from daily_summary('2026-12-10', '2026-12-10')), 4500::bigint, 'cancelled sale excluded from revenue');
select pg_temp.expect_eq((select quantity_sold from product_stats('2026-12-10', '2026-12-10') where product_name = 'Boisson'), 0::bigint, 'cancelled sale excluded from quantities');
select pg_temp.expect_eq((select status from sales where id = 'bbbbbbbb-0000-0000-0000-000000000002'), 'cancelled', 'cancelled sale stays in history');
select pg_temp.expect_eq((select cancelled_transactions from daily_summary('2026-12-10', '2026-12-10')), 1, 'cancelled sale counted separately');

-- Daily closing: once per date
select close_day('2026-12-10');
select pg_temp.expect_eq((select total_revenue_millimes from daily_closures where business_date = '2026-12-10'), 4500::bigint, 'closing totals validated sales only');
select pg_temp.expect_error($$select close_day('2026-12-10')$$, 'second closing of the same date refused');
select pg_temp.expect_error($$select cancel_sale('bbbbbbbb-0000-0000-0000-000000000001')$$, 'cancelling a sale of a closed day refused');
select pg_temp.expect_error($$select record_sale('{"id":"bbbbbbbb-0000-0000-0000-0000000000f3","sold_at":"2026-12-10T12:00:00Z","items":[{"product_id":"aaaaaaaa-0000-0000-0000-000000000001","product_name":"Café Direct","unit_price_millimes":1500,"quantity":1}]}')$$, 'new sale on a closed day refused');
select pg_temp.expect_error($$select close_day('2099-01-01')$$, 'closing a future date refused');
select pg_temp.expect_eq((select count(*) from daily_summary('2026-12-09', '2026-12-11'))::int, 3, 'summary returns days without sales');

-- Isolation: owner 2 sees nothing of owner 1
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
select pg_temp.expect_eq((select count(*) from sales)::int, 0, 'other owner cannot see sales');
select pg_temp.expect_eq((select count(*) from products)::int, 0, 'other owner cannot see products');
select pg_temp.expect_error($$select record_sale('{"id":"bbbbbbbb-0000-0000-0000-0000000000f4","items":[{"product_id":"aaaaaaaa-0000-0000-0000-000000000001","product_name":"Café Direct","unit_price_millimes":1500,"quantity":1}]}')$$, 'other owner cannot sell owner 1 products');
select pg_temp.expect_error($$select cancel_sale('bbbbbbbb-0000-0000-0000-000000000003')$$, 'other owner cannot cancel owner 1 sales');
select pg_temp.expect_error($$select record_sale('{"id":"bbbbbbbb-0000-0000-0000-000000000003","items":[{"product_id":"aaaaaaaa-0000-0000-0000-000000000001","product_name":"x","unit_price_millimes":1500,"quantity":1}]}')$$, 'other owner cannot reuse an existing sale id');

-- Anonymous users get nothing
reset role;
set role anon;
select pg_temp.expect_error($$select * from products$$, 'anon cannot read products');
select pg_temp.expect_error($$select record_sale('{}')$$, 'anon cannot record sales');
reset role;
\o
\echo 'ALL DATABASE TESTS PASSED'
