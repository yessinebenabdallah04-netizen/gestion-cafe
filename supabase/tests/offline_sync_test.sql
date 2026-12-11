-- Offline synchronisation guarantees (owner's Phase 10). Run with npm run test:db.
-- The app sends each sale saved on the device to record_sale with the id it got
-- when it was confirmed, possibly several times (timeouts, restarts). These
-- checks pin down what the queue relies on. Self-contained: its own two owners.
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

create or replace function pg_temp.expect_eq(actual anyelement, expected anyelement, label text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAIL - % : expected %, got %', label, expected, actual;
  end if;
  raise notice 'ok  - %', label;
end $$;

-- A sale as the app's queue sends it (device_id, line ids, snapshots).
create or replace function pg_temp.queued(p_id text, p_sold_at text, p_product text, p_name text, p_price int, p_qty int) returns jsonb
language sql as $$
  select jsonb_build_object('id', p_id, 'sold_at', p_sold_at, 'device_id', 'device-test',
    'items', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'product_id', p_product,
      'product_name', p_name, 'unit_price_millimes', p_price, 'quantity', p_qty)))
$$;

grant execute on all functions in schema pg_temp to anon, authenticated;

insert into auth.users (id, email) values
  ('12121212-1212-1212-1212-121212121212', 'offline-owner@example.test'),
  ('13131313-1313-1313-1313-131313131313', 'offline-other@example.test');

set role authenticated;
select set_config('request.jwt.claim.sub', '12121212-1212-1212-1212-121212121212', false);

insert into products (id, category_id, name, price_millimes)
select '90000000-0000-0000-0000-000000000001', id, 'Express', 1500 from categories where name = 'Café';
insert into products (id, category_id, name, price_millimes)
select '90000000-0000-0000-0000-000000000002', id, 'Citronnade', 2250 from categories where name = 'Jus';
insert into products (id, category_id, name, price_millimes)
select '90000000-0000-0000-0000-000000000003', id, 'Jamais vendu', 1000 from categories where name = 'Autre';

-- 1. Same sale sent three times (timeout, retry, restart): one sale, one number.
select record_sale(pg_temp.queued('91000000-0000-0000-0000-000000000001', '2026-12-09T08:00:00Z', '90000000-0000-0000-0000-000000000001', 'Express', 1500, 2));
select record_sale(pg_temp.queued('91000000-0000-0000-0000-000000000001', '2026-12-09T08:00:00Z', '90000000-0000-0000-0000-000000000001', 'Express', 1500, 2));
select record_sale(pg_temp.queued('91000000-0000-0000-0000-000000000001', '2026-12-09T08:00:00Z', '90000000-0000-0000-0000-000000000001', 'Express', 1500, 2));
select pg_temp.expect_eq((select count(*) from sales where id = '91000000-0000-0000-0000-000000000001')::int, 1, 'retried sale recorded once');
select pg_temp.expect_eq((select count(*) from sale_items where sale_id = '91000000-0000-0000-0000-000000000001')::int, 1, 'its lines recorded once');
select pg_temp.expect_eq((record_sale(pg_temp.queued('91000000-0000-0000-0000-000000000001', '2026-12-09T08:00:00Z', '90000000-0000-0000-0000-000000000001', 'Express', 1500, 2))).sale_number, 1, 'a retry returns the same sale number');
select pg_temp.expect_eq((select device_id from sales where id = '91000000-0000-0000-0000-000000000001'), 'device-test', 'device id kept');

-- 2. Server total = local integer millimes total; snapshots kept.
select record_sale(jsonb_build_object('id', '91000000-0000-0000-0000-000000000002', 'sold_at', '2026-12-09T09:00:00Z', 'device_id', 'device-test',
  'items', jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'product_id', '90000000-0000-0000-0000-000000000001', 'product_name', 'Express (ancien prix)', 'unit_price_millimes', 1450, 'quantity', 3),
    jsonb_build_object('id', gen_random_uuid(), 'product_id', '90000000-0000-0000-0000-000000000002', 'product_name', 'Citronnade', 'unit_price_millimes', 2250, 'quantity', 7))));
select pg_temp.expect_eq((select total_millimes from sales where id = '91000000-0000-0000-0000-000000000002'), 20100::bigint, 'total 3 × 1.450 + 7 × 2.250 = 20.100 DT');
select pg_temp.expect_eq((select string_agg(product_name_snapshot || ':' || unit_price_millimes, ',' order by product_name_snapshot) from sale_items where sale_id = '91000000-0000-0000-0000-000000000002'), 'Citronnade:2250,Express (ancien prix):1450', 'device snapshots (name and price at sale time) kept');

-- 3. The server computes the business day from sold_at (Africa/Tunis), not the device.
select record_sale(pg_temp.queued('91000000-0000-0000-0000-000000000003', '2026-12-09T23:30:00Z', '90000000-0000-0000-0000-000000000002', 'Citronnade', 2250, 1));
select pg_temp.expect_eq((select business_date from sales where id = '91000000-0000-0000-0000-000000000003'), date '2026-12-10', '23:30 UTC is 00:30 on the next Tunis day');
select pg_temp.expect_eq((select created_at > sold_at from sales where id = '91000000-0000-0000-0000-000000000003'), true, 'server receipt time recorded apart from the device time');

-- 4. Device clock in the future: refused with 22023 (the app marks it "Action requise").
select pg_temp.expect_code($$select record_sale(pg_temp.queued('91000000-0000-0000-0000-000000000004', (now() + interval '2 hours')::text, '90000000-0000-0000-0000-000000000001', 'Express', 1500, 1))$$, '22023', 'sale dated 2 h in the future refused');
select pg_temp.expect_eq((select count(*) from sales where id = '91000000-0000-0000-0000-000000000004')::int, 0, 'nothing stored for the refused sale');
select record_sale(pg_temp.queued('91000000-0000-0000-0000-000000000005', (now() + interval '5 minutes')::text, '90000000-0000-0000-0000-000000000001', 'Express', 1500, 1));
select pg_temp.expect_eq((select count(*) from sales where id = '91000000-0000-0000-0000-000000000005')::int, 1, 'clock 5 min ahead tolerated');

-- 5. Closed day: an offline sale for it is refused (P0001), even sent later;
--    a sale that reached the server before the closing still answers a retry.
select close_day('2026-12-09', 2, 23100, 0);
select pg_temp.expect_code($$select record_sale(pg_temp.queued('91000000-0000-0000-0000-000000000006', '2026-12-09T15:00:00Z', '90000000-0000-0000-0000-000000000001', 'Express', 1500, 1))$$, 'P0001', 'offline sale of a closed day refused');
select pg_temp.expect_eq((select count(*) from sales where business_date = '2026-12-09')::int, 2, 'closed day unchanged');
select pg_temp.expect_eq((record_sale(pg_temp.queued('91000000-0000-0000-0000-000000000001', '2026-12-09T08:00:00Z', '90000000-0000-0000-0000-000000000001', 'Express', 1500, 2))).sale_number, 1, 'retry of a sale already recorded before the closing returns it (no error, no duplicate)');
select pg_temp.expect_code($$insert into sales (id, owner_id, sale_number, sold_at, business_date, total_millimes, item_count) values ('91000000-0000-0000-0000-000000000007', '12121212-1212-1212-1212-121212121212', 99, '2026-12-09T15:00:00Z', '2026-12-09', 1500, 1)$$, '42501', 'no direct insert that would bypass record_sale');

-- 6. Product problems.
update products set is_active = false where id = '90000000-0000-0000-0000-000000000002';
select record_sale(pg_temp.queued('91000000-0000-0000-0000-000000000008', '2026-12-10T10:00:00Z', '90000000-0000-0000-0000-000000000002', 'Citronnade', 2250, 1));
select pg_temp.expect_eq((select count(*) from sales where id = '91000000-0000-0000-0000-000000000008')::int, 1, 'product deactivated after an offline sale: the sale is still accepted');
delete from products where id = '90000000-0000-0000-0000-000000000003';
select pg_temp.expect_code($$select record_sale(pg_temp.queued('91000000-0000-0000-0000-000000000009', '2026-12-10T10:00:00Z', '90000000-0000-0000-0000-000000000003', 'Jamais vendu', 1000, 1))$$, '23503', 'product deleted before sync: refused (23503)');
select pg_temp.expect_code($$select record_sale(pg_temp.queued('91000000-0000-0000-0000-00000000000a', '2026-12-10T10:00:00Z', '90000000-0000-0000-0000-000000000001', 'Express', 1500, 1000))$$, '22023', 'quantity above 999 refused');
select pg_temp.expect_code($$select record_sale(pg_temp.queued('91000000-0000-0000-0000-00000000000b', '2026-12-10T10:00:00Z', '90000000-0000-0000-0000-000000000001', '', 1500, 1))$$, '22023', 'missing product name refused');

-- 7. Owner isolation.
select set_config('request.jwt.claim.sub', '13131313-1313-1313-1313-131313131313', false);
select pg_temp.expect_code($$select record_sale(pg_temp.queued('91000000-0000-0000-0000-000000000001', '2026-12-10T10:00:00Z', '90000000-0000-0000-0000-000000000001', 'Express', 1500, 1))$$, '23505', 'another owner cannot reuse a sale id');
select pg_temp.expect_code($$select record_sale(pg_temp.queued('91000000-0000-0000-0000-00000000000c', '2026-12-10T10:00:00Z', '90000000-0000-0000-0000-000000000001', 'Express', 1500, 1))$$, '23503', 'another owner cannot sell the owner''s product');
select pg_temp.expect_eq((select count(*) from sales)::int, 0, 'another owner sees none of the sales');

-- 8. Session expired / missing.
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.expect_code($$select record_sale(pg_temp.queued('91000000-0000-0000-0000-00000000000d', '2026-12-10T10:00:00Z', '90000000-0000-0000-0000-000000000001', 'Express', 1500, 1))$$, '28000', 'no session: refused with 28000 (the app waits for a new sign-in)');
set role anon;
select pg_temp.expect_error($$select record_sale('{}'::jsonb)$$, 'anon cannot record a sale');

-- 9. Statistics count only what the server confirmed.
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '12121212-1212-1212-1212-121212121212', false);
select pg_temp.expect_eq((select (stats_report('2026-12-10', '2026-12-10') -> 'totals' ->> 'revenue')::bigint), 4500::bigint, '10 Dec revenue = the two sales the server accepted (2.250 + 2.250)');
\o
\echo 'OFFLINE SYNC TESTS PASSED'
