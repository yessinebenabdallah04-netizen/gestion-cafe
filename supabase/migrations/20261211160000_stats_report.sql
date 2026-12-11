-- Phase 7: dashboard and statistics.
--
-- Adds per-category and per-hour statistics and stats_report(p_from, p_to),
-- which returns everything a dashboard or statistics screen needs for a period
-- in one request (one database snapshot, one round trip):
--   totals and previous-period totals, one row per day, sales per hour,
--   per-product and per-category quantities, revenue and share.
--
-- Rules (README section H):
--   * only validated sales count; cancelled sales only appear as a count;
--   * all amounts are integer millimes, shares are integer basis points
--     (5294 = 52.94 %), rounded half up;
--   * days and hours are Africa/Tunis business dates and hours;
--   * security invoker + explicit owner filter: RLS applies and every owner
--     only ever sees their own figures; anon cannot execute any of them.
-- The existing daily_summary and product_stats functions are reused unchanged.

-- ---------------------------------------------------------------------------
-- category_stats: every category of the owner (zeros when nothing sold).
-- A sale line is attributed to the product's current category.
-- ---------------------------------------------------------------------------

create or replace function public.category_stats(p_from date, p_to date)
returns table (
  category_id uuid,
  category_name text,
  sort_order integer,
  quantity_sold bigint,
  revenue_millimes bigint,
  share_bp integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  with sold as (
    select p.category_id, sum(si.quantity)::bigint as qty, sum(si.subtotal_millimes)::bigint as revenue
    from public.sale_items si
    join public.sales s on s.id = si.sale_id
    join public.products p on p.id = si.product_id
    where s.owner_id = (select auth.uid())
      and s.status = 'validated'
      and s.business_date between p_from and p_to
    group by p.category_id
  ),
  total as (select coalesce(sum(revenue), 0)::bigint as revenue from sold)
  select c.id, c.name, c.sort_order,
         coalesce(sold.qty, 0), coalesce(sold.revenue, 0),
         case when total.revenue = 0 or sold.revenue is null then 0
              else ((sold.revenue * 20000 + total.revenue) / (total.revenue * 2))::integer end
  from public.categories c
  left join sold on sold.category_id = c.id
  cross join total
  where c.owner_id = (select auth.uid())
  order by coalesce(sold.revenue, 0) desc, coalesce(sold.qty, 0) desc, c.sort_order, c.name
$$;

-- ---------------------------------------------------------------------------
-- hourly_summary: 24 rows (hour 0 to 23, Africa/Tunis), validated sales only.
-- ---------------------------------------------------------------------------

create or replace function public.hourly_summary(p_from date, p_to date)
returns table (
  hour integer,
  revenue_millimes bigint,
  transactions integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  select h,
         coalesce(sum(s.total_millimes), 0)::bigint,
         count(s.id)::integer
  from generate_series(0, 23) as h
  left join public.sales s
    on s.owner_id = (select auth.uid())
   and s.status = 'validated'
   and s.business_date between p_from and p_to
   and extract(hour from s.sold_at at time zone 'Africa/Tunis')::integer = h
  group by h
  order by h
$$;

-- ---------------------------------------------------------------------------
-- stats_report: the whole report for a period of 1 to 366 days.
-- "previous" holds the totals of the comparison period: the one given by
-- p_prev_from / p_prev_to (e.g. the same days of the previous month), or by
-- default the period of the same length just before (for one day: the day
-- before).
-- ---------------------------------------------------------------------------

create or replace function public.stats_report(
  p_from date,
  p_to date,
  p_prev_from date default null,
  p_prev_to date default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  v_days integer;
  v_prev_from date;
  v_prev_to date;
begin
  if v_owner is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;
  if p_from is null or p_to is null then
    raise exception 'Période invalide' using errcode = '22023';
  end if;
  if p_from > p_to then
    raise exception 'La date de début doit précéder la date de fin' using errcode = '22023';
  end if;
  v_days := p_to - p_from + 1;
  if v_days > 366 then
    raise exception 'Période trop longue : 366 jours au maximum' using errcode = '22023';
  end if;
  if (p_prev_from is null) <> (p_prev_to is null) then
    raise exception 'Période de comparaison invalide' using errcode = '22023';
  end if;
  if p_prev_from is null then
    v_prev_to := p_from - 1;
    v_prev_from := p_from - v_days;
  else
    if p_prev_from > p_prev_to or p_prev_to - p_prev_from + 1 > 366 then
      raise exception 'Période de comparaison invalide' using errcode = '22023';
    end if;
    v_prev_from := p_prev_from;
    v_prev_to := p_prev_to;
  end if;

  return jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'totals', (
      select jsonb_build_object(
        'revenue', coalesce(sum(s.total_millimes) filter (where s.status = 'validated'), 0),
        'sales', count(*) filter (where s.status = 'validated'),
        'items', coalesce(sum(s.item_count) filter (where s.status = 'validated'), 0),
        'cancelled', count(*) filter (where s.status = 'cancelled'))
      from public.sales s
      where s.owner_id = v_owner and s.business_date between p_from and p_to),
    'previous', (
      select jsonb_build_object(
        'from', v_prev_from,
        'to', v_prev_to,
        'revenue', coalesce(sum(s.total_millimes) filter (where s.status = 'validated'), 0),
        'sales', count(*) filter (where s.status = 'validated'),
        'items', coalesce(sum(s.item_count) filter (where s.status = 'validated'), 0),
        'cancelled', count(*) filter (where s.status = 'cancelled'))
      from public.sales s
      where s.owner_id = v_owner and s.business_date between v_prev_from and v_prev_to),
    'days', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'date', d.business_date,
               'revenue', d.revenue_millimes,
               'sales', d.transactions,
               'items', d.products_sold,
               'cancelled', d.cancelled_transactions) order by d.business_date), '[]'::jsonb)
      from public.daily_summary(p_from, p_to) d),
    'hours', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'hour', h.hour,
               'revenue', h.revenue_millimes,
               'sales', h.transactions) order by h.hour), '[]'::jsonb)
      from public.hourly_summary(p_from, p_to) h),
    'products', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', ps.product_id,
               'name', ps.product_name,
               'category', ps.category_name,
               'active', ps.is_active,
               'quantity', ps.quantity_sold,
               'revenue', ps.revenue_millimes,
               'share_bp', ps.share_bp) order by ps.quantity_sold desc, ps.revenue_millimes desc, ps.product_name), '[]'::jsonb)
      from public.product_stats(p_from, p_to) ps),
    'categories', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', cs.category_id,
               'name', cs.category_name,
               'quantity', cs.quantity_sold,
               'revenue', cs.revenue_millimes,
               'share_bp', cs.share_bp) order by cs.revenue_millimes desc, cs.quantity_sold desc, cs.sort_order, cs.category_name), '[]'::jsonb)
      from public.category_stats(p_from, p_to) cs)
  );
end;
$$;

revoke all on function public.category_stats(date, date) from public, anon;
revoke all on function public.hourly_summary(date, date) from public, anon;
revoke all on function public.stats_report(date, date, date, date) from public, anon;
grant execute on function public.category_stats(date, date) to authenticated;
grant execute on function public.hourly_summary(date, date) to authenticated;
grant execute on function public.stats_report(date, date, date, date) to authenticated;
