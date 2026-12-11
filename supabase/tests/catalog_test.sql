-- Products and categories tests (Phase 5). Run with npm run test:db.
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
  ('55555555-5555-5555-5555-555555555555', 'catalog-owner@example.test'),
  ('66666666-6666-6666-6666-666666666666', 'catalog-other@example.test');

set role authenticated;
select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555555', false);

-- Categories: create, rename, reorder, delete when empty
insert into categories (id, name, sort_order) values ('c0000000-0000-0000-0000-000000000001', 'Viennoiseries', 7);
select pg_temp.expect_eq((select owner_id from categories where id = 'c0000000-0000-0000-0000-000000000001'), '55555555-5555-5555-5555-555555555555'::uuid, 'new category gets the owner automatically');
update categories set name = 'Pâtisseries', sort_order = 0 where id = 'c0000000-0000-0000-0000-000000000001';
select pg_temp.expect_eq((select name from categories where id = 'c0000000-0000-0000-0000-000000000001'), 'Pâtisseries', 'owner can rename and reorder a category');
select pg_temp.expect_error($$insert into categories (name) values ('pâtisseries')$$, 'duplicate category name refused (case-insensitive)');
select pg_temp.expect_error($$insert into categories (name) values ('   ')$$, 'blank category name refused');

-- Products: create with integer millimes, edit, deactivate, move category
insert into products (id, category_id, name, price_millimes)
select 'd0000000-0000-0000-0000-000000000001', id, 'Croissant', 1200 from categories where name = 'Pâtisseries';
select pg_temp.expect_eq((select price_millimes from products where id = 'd0000000-0000-0000-0000-000000000001'), 1200::bigint, 'product price stored as integer millimes');
select pg_temp.expect_error($$insert into products (category_id, name, price_millimes) select id, 'Fraction', '1.5' from categories limit 1$$, 'fractional millimes refused (as sent by the API)');
select pg_temp.expect_error($$insert into products (category_id, name, price_millimes) select id, 'Trop cher', 10000001 from categories limit 1$$, 'price above 10 000 DT refused');
select pg_temp.expect_error($$insert into products (category_id, name, price_millimes) select id, repeat('x', 81), 1000 from categories limit 1$$, 'product name longer than 80 refused');
update products set price_millimes = 1300, name = 'Croissant beurre' where id = 'd0000000-0000-0000-0000-000000000001';
select pg_temp.expect_eq((select price_millimes from products where id = 'd0000000-0000-0000-0000-000000000001'), 1300::bigint, 'owner can edit name and price');
update products set is_active = false where id = 'd0000000-0000-0000-0000-000000000001';
select pg_temp.expect_eq((select is_active from products where id = 'd0000000-0000-0000-0000-000000000001'), false, 'owner can deactivate a product');
update products set category_id = (select id from categories where name = 'Café') where id = 'd0000000-0000-0000-0000-000000000001';
select pg_temp.expect_eq((select c.name from products p join categories c on c.id = p.category_id where p.id = 'd0000000-0000-0000-0000-000000000001'), 'Café', 'owner can move a product to another category');

-- Delete rules
select pg_temp.expect_error($$delete from categories where name = 'Café'$$, 'category with products cannot be deleted');
delete from categories where id = 'c0000000-0000-0000-0000-000000000001';
select pg_temp.expect_eq((select count(*) from categories where id = 'c0000000-0000-0000-0000-000000000001')::int, 0, 'empty category can be deleted');

insert into products (id, category_id, name, price_millimes)
select 'd0000000-0000-0000-0000-000000000002', id, 'Eau 0.5L', 800 from categories where name = 'Eau';
select record_sale('{"id":"e0000000-0000-0000-0000-000000000001","sold_at":"2026-12-09T09:00:00Z","items":[{"product_id":"d0000000-0000-0000-0000-000000000002","product_name":"Eau 0.5L","unit_price_millimes":800,"quantity":1}]}');
select pg_temp.expect_error($$delete from products where id = 'd0000000-0000-0000-0000-000000000002'$$, 'sold product cannot be deleted');
delete from products where id = 'd0000000-0000-0000-0000-000000000001';
select pg_temp.expect_eq((select count(*) from products where id = 'd0000000-0000-0000-0000-000000000001')::int, 0, 'never-sold product can be deleted');

select set_config('test.foreign_category', (select id::text from categories where name = 'Eau'), false);

-- Another owner
select set_config('request.jwt.claim.sub', '66666666-6666-6666-6666-666666666666', false);
select pg_temp.expect_error($$insert into products (category_id, name, price_millimes) values (current_setting('test.foreign_category')::uuid, 'Eau volée', 1000)$$, 'other owner cannot attach a product to the owner''s category');
insert into products (category_id, name, price_millimes) select id, 'Croissant beurre', 1300 from categories where name = 'Café';
select pg_temp.expect_eq((select count(*) from products)::int, 1, 'same product name allowed for a different owner, sees only own products');
delete from categories where name = 'Thé';
update categories set name = 'Renommée' where owner_id = '55555555-5555-5555-5555-555555555555';
reset role;
select pg_temp.expect_eq((select count(*) from categories where owner_id = '55555555-5555-5555-5555-555555555555' and name in ('Thé', 'Renommée'))::int, 1, 'other owner cannot rename or delete owner categories');
\o
\echo 'CATALOG TESTS PASSED'
