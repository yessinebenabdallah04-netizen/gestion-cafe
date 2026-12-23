-- After the Phase 15.3 migrations: every existing row is unchanged.
do $$
declare r record; v_owner uuid; v_n int := 0;
begin
  for r in
    select b.what, b.content is not distinct from n.content as same from public.purchases_upgrade_before b join (
      select 'movements' as what, md5(string_agg(concat_ws('|', id, seq, product_id, type, unit, quantity_milli, before_milli, after_milli, reason, sale_id, occurred_at), ',' order by owner_id, seq)) as content from public.stock_movements
      union all select 'stock', md5(string_agg(s::text, ',' order by product_id)) from public.product_stock s
      union all select 'lots', md5(string_agg(l::text, ',' order by id)) from public.stock_lots l
      union all select 'allocations', md5(string_agg(a::text, ',' order by movement_id, lot_id)) from public.stock_lot_allocations a
      union all select 'costs', md5(string_agg(c::text, ',' order by sale_item_id)) from public.sale_item_costs c
      union all select 'products', md5(string_agg(p::text, ',' order by id)) from public.products p
      union all select 'sales', md5(string_agg(s::text, ',' order by id)) from public.sales s
      union all select 'items', md5(string_agg(i::text, ',' order by id)) from public.sale_items i) n using (what)
  loop
    if not r.same then raise exception 'FAIL - upgrade changed %', r.what; end if;
    raise notice 'ok  - upgrade to purchases: % unchanged', r.what;
  end loop;
  -- The reports work on data older than lots.
  for v_owner in select distinct owner_id from public.stock_movements loop
    perform set_config('request.jwt.claim.sub', v_owner::text, true);
    perform public.profit_report('2026-01-01', '2026-12-31'), public.stock_report(), public.movements_report('{}'), public.purchases_report('{}');
    v_n := v_n + (select count(*) from public.purchase_rows() where status = 'archived' and unknown_milli = quantity_milli);
  end loop;
  if v_n = 0 then raise exception 'FAIL - no purchase older than lots in this test'; end if;
  raise notice 'ok  - purchases older than lots keep an unknown cost, and every report works';
end $$;
drop table public.purchases_upgrade_before;
