-- Authentication and owner-isolation tests (Phase 4). Run with npm run test:db.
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
  ('33333333-3333-3333-3333-333333333333', 'auth-owner@example.test'),
  ('44444444-4444-4444-4444-444444444444', 'auth-other@example.test');

-- Owner A
set role authenticated;
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);

select pg_temp.expect_eq((select count(*) from profiles)::int, 1, 'owner sees only their own profile');
select pg_temp.expect_eq((select id from profiles), '33333333-3333-3333-3333-333333333333'::uuid, 'the visible profile is the owner''s');
select pg_temp.expect_eq((select count(*) from categories)::int, 6, 'owner sees only their own 6 categories');

update profiles set cafe_name = 'Café Test', display_name = 'Propriétaire';
select pg_temp.expect_eq((select cafe_name from profiles), 'Café Test', 'owner can rename their café');
select pg_temp.expect_error($$update profiles set id = '44444444-4444-4444-4444-444444444444'$$, 'owner cannot change their profile id');
select pg_temp.expect_error($$update profiles set created_at = now() - interval '1 year'$$, 'owner cannot change profile timestamps');
select pg_temp.expect_error($$insert into profiles (id) values ('44444444-4444-4444-4444-444444444444')$$, 'owner cannot create another profile');
select pg_temp.expect_error($$delete from profiles$$, 'owner cannot delete their profile');

select pg_temp.expect_error($$truncate sales cascade$$, 'owner cannot truncate sales (would bypass RLS)');
select pg_temp.expect_error($$truncate products cascade$$, 'owner cannot truncate products');
select pg_temp.expect_error($$insert into categories (owner_id, name) values ('44444444-4444-4444-4444-444444444444', 'Intrus')$$, 'owner cannot create a category for another owner');

insert into products (id, category_id, name, price_millimes)
select 'dddddddd-0000-0000-0000-000000000001', id, 'Express', 1800 from categories where name = 'Café';

-- Owner B cannot see or change owner A's data
select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', false);
select pg_temp.expect_eq((select count(*) from categories where owner_id = '33333333-3333-3333-3333-333333333333')::int, 0, 'other owner cannot see categories');
select pg_temp.expect_eq((select count(*) from profiles where id = '33333333-3333-3333-3333-333333333333')::int, 0, 'other owner cannot see the profile');
update products set price_millimes = 1 where id = 'dddddddd-0000-0000-0000-000000000001';
update profiles set cafe_name = 'Piraté' where id = '33333333-3333-3333-3333-333333333333';
delete from products where id = 'dddddddd-0000-0000-0000-000000000001';

-- Signed out (no JWT subject) as authenticated role: nothing visible
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.expect_eq((select count(*) from products)::int, 0, 'no session: no products visible');

reset role;
select pg_temp.expect_eq((select price_millimes from products where id = 'dddddddd-0000-0000-0000-000000000001'), 1800::bigint, 'other owner cannot change or delete products');
select pg_temp.expect_eq((select cafe_name from profiles where id = '33333333-3333-3333-3333-333333333333'), 'Café Test', 'other owner cannot change the profile');

-- Anonymous (not signed in)
set role anon;
select pg_temp.expect_error($$select * from profiles$$, 'anon cannot read profiles');
select pg_temp.expect_error($$select * from categories$$, 'anon cannot read categories');
select pg_temp.expect_error($$select * from sales$$, 'anon cannot read sales');
select pg_temp.expect_error($$select close_day('2026-12-10')$$, 'anon cannot close a day');
select pg_temp.expect_error($$select product_stats('2026-12-10', '2026-12-10')$$, 'anon cannot read statistics');
reset role;
\o
\echo 'AUTH TESTS PASSED'
