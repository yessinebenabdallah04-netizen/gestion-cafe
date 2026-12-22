-- Before the Phase 15.3 migrations, on a database that already holds stock, sales and lots.
create table public.purchases_upgrade_before as
select 'movements' as what, md5(string_agg(concat_ws('|', id, seq, product_id, type, unit, quantity_milli, before_milli, after_milli, reason, sale_id, occurred_at), ',' order by owner_id, seq)) as content from public.stock_movements
union all select 'stock', md5(string_agg(s::text, ',' order by product_id)) from public.product_stock s
union all select 'lots', md5(string_agg(l::text, ',' order by id)) from public.stock_lots l
union all select 'allocations', md5(string_agg(a::text, ',' order by movement_id, lot_id)) from public.stock_lot_allocations a
union all select 'costs', md5(string_agg(c::text, ',' order by sale_item_id)) from public.sale_item_costs c
union all select 'products', md5(string_agg(p::text, ',' order by id)) from public.products p
union all select 'sales', md5(string_agg(s::text, ',' order by id)) from public.sales s
union all select 'items', md5(string_agg(i::text, ',' order by id)) from public.sale_items i;
