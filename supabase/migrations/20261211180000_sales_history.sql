-- Sales history filters (owner's Phase 9). Read-only: nothing here writes
-- sales, sale items or closings.
--
-- * filtered_sales(from, to, status, sale_number, product_id): the owner's
--   sales matching every given filter (null = no filter), as rows of
--   public.sales, so the app pages and orders them like the plain history
--   (PostgREST: order=sold_at.desc,sale_number.desc + range). Business dates
--   are Africa/Tunis dates (sales.business_date), both ends included.
--   The product filter keeps the whole sale when one of its lines is that
--   product; lines keep their historical name and price snapshots.
-- * sales_history_summary(same filters): totals of the filtered sales in one
--   request. Completed (validated) sales only for revenue, items and average;
--   cancelled sales only as a count. With a product filter it also gives that
--   product's quantity and revenue within the completed sales.
-- * history_products(): every product that appears in the owner's sales,
--   active or deactivated, with its current name and the names it was sold
--   under, for the product filter.
--
-- All three are security invoker with an explicit owner_id = auth.uid()
-- filter: Row Level Security applies, anon cannot execute them.

create index if not exists sale_items_owner_product_sale_idx
  on public.sale_items (owner_id, product_id, sale_id);

create or replace function public.filtered_sales(
  p_from date default null,
  p_to date default null,
  p_status text default null,
  p_sale_number integer default null,
  p_product_id uuid default null
)
returns setof public.sales
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;
  if p_status is not null and p_status not in ('validated', 'cancelled') then
    raise exception 'Statut invalide' using errcode = '22023';
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    raise exception 'La date de début doit précéder la date de fin' using errcode = '22023';
  end if;
  if p_sale_number is not null and p_sale_number <= 0 then
    raise exception 'Numéro de vente invalide' using errcode = '22023';
  end if;

  return query
  select s.*
  from public.sales s
  where s.owner_id = auth.uid()
    and (p_from is null or s.business_date >= p_from)
    and (p_to is null or s.business_date <= p_to)
    and (p_status is null or s.status = p_status)
    and (p_sale_number is null or s.sale_number = p_sale_number)
    and (p_product_id is null or exists (
      select 1 from public.sale_items i
      where i.owner_id = s.owner_id and i.product_id = p_product_id and i.sale_id = s.id
    ));
end;
$$;

create or replace function public.sales_history_summary(
  p_from date default null,
  p_to date default null,
  p_status text default null,
  p_sale_number integer default null,
  p_product_id uuid default null
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with f as (
    select * from public.filtered_sales(p_from, p_to, p_status, p_sale_number, p_product_id)
  ),
  t as (
    select
      count(*) filter (where status = 'validated')::integer as completed,
      count(*) filter (where status = 'cancelled')::integer as cancelled,
      coalesce(sum(total_millimes) filter (where status = 'validated'), 0)::bigint as revenue,
      coalesce(sum(item_count) filter (where status = 'validated'), 0)::bigint as items
    from f
  ),
  p as (
    select coalesce(sum(i.quantity), 0)::bigint as quantity,
           coalesce(sum(i.subtotal_millimes), 0)::bigint as revenue
    from f join public.sale_items i on i.sale_id = f.id and i.owner_id = f.owner_id
    where p_product_id is not null and f.status = 'validated' and i.product_id = p_product_id
  )
  select jsonb_build_object(
    'completed', t.completed,
    'cancelled', t.cancelled,
    'revenue', t.revenue,
    'items', t.items,
    'average', case when t.completed = 0 then 0 else (t.revenue * 2 + t.completed) / (t.completed * 2) end,
    'product', case when p_product_id is null then null
                    else jsonb_build_object('quantity', p.quantity, 'revenue', p.revenue) end
  )
  from t, p
$$;

create or replace function public.history_products()
returns table (id uuid, name text, is_active boolean, sold_names text[])
language sql
stable
security invoker
set search_path = ''
as $$
  select pr.id, pr.name, pr.is_active,
         array_agg(distinct i.product_name_snapshot order by i.product_name_snapshot)
  from public.products pr
  join public.sale_items i on i.product_id = pr.id and i.owner_id = pr.owner_id
  where pr.owner_id = auth.uid()
  group by pr.id, pr.name, pr.is_active
  order by lower(pr.name)
$$;

revoke all on function public.filtered_sales(date, date, text, integer, uuid) from public, anon;
revoke all on function public.sales_history_summary(date, date, text, integer, uuid) from public, anon;
revoke all on function public.history_products() from public, anon;
grant execute on function public.filtered_sales(date, date, text, integer, uuid) to authenticated;
grant execute on function public.sales_history_summary(date, date, text, integer, uuid) to authenticated;
grant execute on function public.history_products() to authenticated;
