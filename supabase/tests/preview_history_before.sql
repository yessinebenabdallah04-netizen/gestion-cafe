-- Stock histories for the opening-lot rule, before the Phase 15.1 migration (see preview_history_after.sql). Most can only
-- come from direct changes in the database: the app always writes a complete history.
\set ON_ERROR_STOP on
\set QUIET on

reset role;
insert into auth.users (id, email) values ('d1000000-0000-0000-0000-000000000001', 'preview-owner@example.test');

-- p_moves: "type:unit:before:after" in pieces, in order. p_unit and p_quantity: today's settings.
create or replace function pg_temp.history(p_name text, p_unit text, p_quantity bigint, p_moves text[], p_price bigint default 500) returns void language plpgsql as $$
declare
  v_owner uuid := 'd1000000-0000-0000-0000-000000000001';
  v_product uuid := gen_random_uuid();
  v_move text;
  f text[];
begin
  insert into public.products (id, owner_id, category_id, name, price_millimes)
  select v_product, v_owner, id, p_name, 1000 from public.categories where owner_id = v_owner and name = 'Autre';
  insert into public.product_stock (product_id, owner_id, unit, quantity_milli, purchase_price_millimes) values (v_product, v_owner, p_unit, p_quantity * 1000, p_price);
  foreach v_move in array p_moves loop
    f := string_to_array(v_move, ':');
    insert into public.stock_movements (id, owner_id, seq, product_id, product_name_snapshot, type, unit, quantity_milli, before_milli, after_milli, created_by, occurred_at)
    values (gen_random_uuid(), v_owner, (select coalesce(max(seq), 0) + 1 from public.stock_movements where owner_id = v_owner), v_product, p_name, f[1], f[2],
      (f[4]::bigint - f[3]::bigint) * 1000, f[3]::bigint * 1000, f[4]::bigint * 1000, v_owner, now());
  end loop;
end $$;

select pg_temp.history('H1 complet', 'piece', 12, '{initial:piece:0:10,entry:piece:10:15,exit:piece:15:12}');
select pg_temp.history('H2 aucun mouvement', 'piece', 10, '{}');
select pg_temp.history('H3 sans premier comptage', 'piece', 10, '{entry:piece:0:10}');
select pg_temp.history('H4 deux comptages, même unité', 'piece', 8, '{initial:piece:0:10,correction:piece:10:0,initial:piece:0:8}');
select pg_temp.history('H5 unité changée puis remise', 'piece', 9, '{initial:piece:0:10,correction:piece:10:0,initial:box:0:2,correction:box:2:0,initial:piece:0:9}');
select pg_temp.history('H6 unité modifiée sans comptage', 'box', 10, '{initial:piece:0:10}');
select pg_temp.history('H7 quantité modifiée sans mouvement', 'piece', 11, '{initial:piece:0:10}');
select pg_temp.history('H8 mouvement manquant', 'piece', 7, '{initial:piece:0:10,exit:piece:9:7}');
select pg_temp.history('H9 comptage pas en premier', 'piece', 10, '{entry:piece:0:5,initial:piece:5:10}');
select pg_temp.history('H10 sans prix, sans historique', 'piece', 10, '{}', null);
select pg_temp.history('H12 prix à zéro, sans historique', 'piece', 10, '{}', 0);
select pg_temp.history('H13 stock vide, sans historique', 'piece', 0, '{}');

-- Real functions: a pause then a new count is not a unit change.
insert into public.products (id, owner_id, category_id, name, price_millimes)
select 'd4000000-0000-0000-0000-000000000011', owner_id, id, 'H11 pause et reprise', 1000 from public.categories
where owner_id = 'd1000000-0000-0000-0000-000000000001' and name = 'Autre';
set role authenticated;
select set_config('request.jwt.claim.sub', 'd1000000-0000-0000-0000-000000000001', false);
select configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', 'd4000000-0000-0000-0000-000000000011', 'tracking', true, 'unit', 'piece', 'quantity_milli', 10000, 'purchase_price_millimes', 500));
select configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', 'd4000000-0000-0000-0000-000000000011', 'tracking', false));
select configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', 'd4000000-0000-0000-0000-000000000011', 'tracking', true, 'unit', 'piece', 'quantity_milli', 6000, 'purchase_price_millimes', 500));
reset role;
