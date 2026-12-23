-- CaféManager — Phase 15.2 / 15.5: stock, purchase, movement and profit reports
--
-- Run after 20261223120000_purchases_losses.sql. Read-only functions: no table
-- and no row is changed. They run as the signed-in owner (security invoker +
-- Row Level Security) and filter on the owner as well.
--
-- Rules of every figure:
-- * Only validated sales count. Revenue includes every sale, known cost or not.
-- * Gross profit covers only the lines whose cost is known entirely
--   (sale_item_costs.cost_status = 'complete'). The other lines are never
--   counted with a cost of zero: their revenue is reported as not covered.
-- * Purchases, cost of sales, losses and stock value are four different figures.
--   A purchase becomes a cost of sales (or a loss) only when it leaves the stock.
-- * A purchase counts once: a corrected cost replaces the old one, and a
--   cancelled part is deducted from the purchase itself.
-- * Dates are Africa/Tunis business dates; money is in integer millimes.

begin;

-- Search without accents or capitals.
create function public.search_key(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select translate(lower(coalesce(p_text, '')), 'àâäéèêëîïôöùûüç', 'aaaeeeeiioouuuc')
$$;

-- One row per purchase, dated by the purchase date, or by the day of the entry
-- when it was not given. The lots of a purchase (the original one and those that
-- replaced it to correct a cost) share its fifo_seq.
create function public.purchase_rows(p_from date default null, p_to date default null, p_product uuid default null)
returns table (
  id uuid, seq bigint, product_id uuid, product_name text, unit text, day date, purchase_date date, occurred_at timestamptz,
  supplier text, reference text, note text, quantity_milli bigint, unit_cost_millimes bigint, total_cost_millimes bigint,
  remaining_milli bigint, cancelled_milli bigint,
  -- Cost of what was not cancelled, corrections included, and quantity of it whose cost is unknown.
  net_cost_millimes bigint, unknown_milli bigint, cost_corrected boolean, status text
)
language sql
stable
security invoker
set search_path = ''
as $$
  select m.id, m.seq, m.product_id, m.product_name_snapshot, m.unit, d.day, r.purchase_date, m.occurred_at,
         m.supplier, r.reference, m.reason, m.quantity_milli, r.unit_cost_millimes, r.total_cost_millimes,
         coalesce(n.remaining, 0)::bigint, x.cancelled,
         coalesce(n.cost, 0)::bigint, coalesce(n.unknown, m.quantity_milli)::bigint, coalesce(n.lots > 1, false),
         case when x.cancelled = m.quantity_milli then 'cancelled'
              when x.cancelled > 0 then 'partly_cancelled'
              when r.id is null then 'archived' -- entered before purchase lots existed
              when n.remaining = 0 then 'used'
              when n.remaining < m.quantity_milli then 'partly_used'
              else 'in_stock' end
  from public.stock_movements m
  left join public.stock_lots r on r.movement_id = m.id and r.owner_id = m.owner_id and r.source = 'purchase' and r.replaces_lot_id is null
  cross join lateral (select coalesce(r.stock_date, public.tunis_date(m.occurred_at)) as day) d
  cross join lateral (
    select coalesce(-sum(c.quantity_milli), 0)::bigint as cancelled from public.stock_movements c where c.purchase_id = m.id
  ) x
  left join lateral (
    select count(*) as lots, sum(l.remaining_milli) as remaining,
           sum(coalesce(l.total_cost_millimes, 0) + a.cost) as cost,
           sum(case when l.total_cost_millimes is null then l.received_milli + a.quantity else 0 end) as unknown
    from public.stock_lots l
    -- What left the lot without being used: cancelled, or moved to the lot that corrects its cost.
    cross join lateral (
      select coalesce(sum(al.quantity_milli), 0) as quantity, coalesce(sum(al.cost_millimes), 0) as cost
      from public.stock_lot_allocations al
      join public.stock_movements am on am.id = al.movement_id
      where al.lot_id = l.id and (am.type = 'purchase_cancel' or (am.type = 'correction' and am.quantity_milli = 0))
    ) a
    where l.owner_id = m.owner_id and l.product_id = m.product_id and l.source = 'purchase' and l.fifo_seq = m.seq
  ) n on r.id is not null
  where m.owner_id = (select auth.uid()) and m.type = 'entry'
    and (p_product is null or m.product_id = p_product)
    and (p_from is null or d.day >= p_from) and (p_to is null or d.day <= p_to)
$$;

-- ---------------------------------------------------------------------------
-- purchases_report: totals of a period and one page of purchases, latest first.
-- p = { "from", "to": date | null, "product_id": uuid | null, "search": text | null,
--       "before_day": date, "before_seq": int (last row already shown), "limit": int }
-- ---------------------------------------------------------------------------

create function public.purchases_report(p jsonb)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with matching as materialized (
    select pr.*, c.name as category_name
    from public.purchase_rows((p ->> 'from')::date, (p ->> 'to')::date, (p ->> 'product_id')::uuid) pr
    join public.products pd on pd.id = pr.product_id
    join public.categories c on c.id = pd.category_id
    where coalesce(btrim(p ->> 'search'), '') = ''
       or position(public.search_key(btrim(p ->> 'search')) in
            public.search_key(concat_ws(' ', pr.product_name, pd.name, pr.supplier, pr.reference, pr.note))) > 0
  ), page as (
    select * from matching
    where p ->> 'before_seq' is null
       or (day, seq) < ((p ->> 'before_day')::date, (p ->> 'before_seq')::bigint)
    order by day desc, seq desc
    limit least(greatest(coalesce((p ->> 'limit')::integer, 50), 1), 200)
  )
  select jsonb_build_object(
    'count', (select count(*) from matching where status <> 'cancelled'),
    'cancelled_count', (select count(*) from matching where status = 'cancelled'),
    'cost', (select coalesce(sum(net_cost_millimes), 0) from matching),
    'unknown_count', (select count(*) from matching where unknown_milli > 0),
    'rows', (select coalesce(jsonb_agg(to_jsonb(page) order by day desc, seq desc), '[]') from page))
$$;

-- ---------------------------------------------------------------------------
-- movements_report: one page of the journal, latest first, with costs and lots.
-- p = { "from", "to": date | null, "product_id", "category_id": uuid | null,
--       "types": [text] | null, "search": text | null, "before_seq": int | null, "limit": int }
-- total_cost is null unless the cost of the whole quantity is known.
-- ---------------------------------------------------------------------------

create function public.movements_report(p jsonb)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with page as (
    select m.*, c.name as category_name, s.sale_number, s.business_date,
           coalesce(own.reference, origin.reference) as reference, own.purchase_date,
           own.total_cost_millimes as own_cost, own.unit_cost_millimes as own_unit_cost, own.received_milli as own_quantity
    from public.stock_movements m
    join public.products pd on pd.id = m.product_id
    join public.categories c on c.id = pd.category_id
    left join public.sales s on s.id = m.sale_id
    -- The lot this movement created. A legacy lot holds what remained on the day
    -- of the migration, not the quantity of its movement.
    left join public.stock_lots own on own.movement_id = m.id and own.source <> 'legacy'
    left join public.stock_lots origin on origin.movement_id = m.purchase_id and origin.replaces_lot_id is null
    where m.owner_id = (select auth.uid())
      and (p ->> 'product_id' is null or m.product_id = (p ->> 'product_id')::uuid)
      and (p ->> 'category_id' is null or pd.category_id = (p ->> 'category_id')::uuid)
      and (jsonb_typeof(p -> 'types') is distinct from 'array' or p -> 'types' ? m.type)
      and (p ->> 'from' is null or m.occurred_at >= ((p ->> 'from')::date)::timestamp at time zone 'Africa/Tunis')
      and (p ->> 'to' is null or m.occurred_at < ((p ->> 'to')::date + 1)::timestamp at time zone 'Africa/Tunis')
      and (p ->> 'before_seq' is null or m.seq < (p ->> 'before_seq')::bigint)
      and (coalesce(btrim(p ->> 'search'), '') = ''
           or position(public.search_key(btrim(p ->> 'search')) in public.search_key(concat_ws(' ', m.product_name_snapshot, pd.name,
                m.reason, m.supplier, own.reference, origin.reference, 'n°' || s.sale_number))) > 0)
    order by m.seq desc
    limit least(greatest(coalesce((p ->> 'limit')::integer, 50), 1), 200)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', g.id, 'seq', g.seq, 'product_id', g.product_id, 'product_name', g.product_name_snapshot, 'category_name', g.category_name,
    'type', g.type, 'unit', g.unit, 'quantity_milli', g.quantity_milli, 'before_milli', g.before_milli, 'after_milli', g.after_milli,
    'reason', g.reason, 'occurred_at', g.occurred_at, 'created_at', g.created_at, 'device_id', g.device_id,
    'sale_id', g.sale_id, 'sale_number', g.sale_number, 'supplier', g.supplier, 'reference', g.reference,
    'purchase_id', g.purchase_id, 'purchase_date', g.purchase_date,
    'known_cost', k.known, 'unknown_milli', k.unknown,
    'total_cost', case when k.unknown = 0 then k.known end,
    'unit_cost', case when k.unknown = 0 then coalesce(g.own_unit_cost, round(k.known::numeric * 1000 / nullif(abs(g.quantity_milli), 0))) end,
    'lots', a.lots) order by g.seq desc), '[]')
  from page g
  cross join lateral (
    select coalesce(sum(abs(al.cost_millimes)), 0) as cost,
           coalesce(sum(abs(al.quantity_milli)) filter (where al.cost_millimes is not null), 0) as covered,
           coalesce(jsonb_agg(jsonb_build_object('day', l.stock_date, 'quantity_milli', al.quantity_milli, 'cost', al.cost_millimes,
             'unit_cost', l.unit_cost_millimes, 'source', l.source, 'reference', l.reference) order by al.position), '[]') as lots
    from public.stock_lot_allocations al
    join public.stock_lots l on l.id = al.lot_id
    where al.movement_id = g.id and g.quantity_milli <> 0
  ) a
  cross join lateral (
    select (a.cost + coalesce(g.own_cost, 0))::bigint as known,
           case when g.quantity_milli = 0 then case when g.own_quantity is not null and g.own_cost is null then g.own_quantity else 0 end
                else abs(g.quantity_milli) - a.covered - case when g.own_cost is not null then g.own_quantity else 0 end end::bigint as unknown
  ) k
$$;

-- ---------------------------------------------------------------------------
-- stock_report: every product with its stock, known value and last movement.
-- value = remaining cost of its lots; unknown_milli = stock whose cost is unknown;
-- consistent = quantity, lots and journal agree.
-- ---------------------------------------------------------------------------

create function public.stock_report()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id', pd.id, 'name', pd.name, 'category_id', c.id, 'category_name', c.name, 'active', pd.is_active,
    'tracking', coalesce(st.tracking, false), 'unit', st.unit, 'quantity_milli', st.quantity_milli,
    'value', l.value, 'unknown_milli', l.unknown, 'lots', l.lots,
    'last_type', m.type, 'last_at', m.occurred_at,
    'consistent', st.product_id is null or (st.quantity_milli = l.remaining and st.quantity_milli = coalesce(m.after_milli, st.quantity_milli))
  ) order by c.sort_order, c.name, pd.name), '[]')
  from public.products pd
  join public.categories c on c.id = pd.category_id
  left join public.product_stock st on st.product_id = pd.id
  cross join lateral (
    select coalesce(sum(sl.remaining_milli), 0) as remaining, coalesce(sum(sl.remaining_cost_millimes), 0) as value,
           coalesce(sum(sl.remaining_milli) filter (where sl.remaining_cost_millimes is null), 0) as unknown, count(*) as lots
    from public.stock_lots sl
    where sl.owner_id = pd.owner_id and sl.product_id = pd.id and sl.remaining_milli > 0
  ) l
  left join lateral (
    select sm.type, sm.occurred_at, sm.after_milli from public.stock_movements sm
    where sm.owner_id = pd.owner_id and sm.product_id = pd.id order by sm.seq desc limit 1
  ) m on true
  where pd.owner_id = (select auth.uid())
$$;

-- ---------------------------------------------------------------------------
-- profit_report: everything the statistics and profitability screens show for a
-- period of 1 to 366 days, plus the twelve months that end with it.
-- known_revenue and cost cover the same lines, those whose cost is complete:
-- gross profit = known_revenue - cost. revenue - known_revenue has no known cost.
-- ---------------------------------------------------------------------------

create function public.profit_report(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_months date := (date_trunc('month', p_to::timestamp) - interval '11 months')::date;
  v_result jsonb;
begin
  if v_owner is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 365 then
    raise exception 'Période invalide : 1 à 366 jours' using errcode = '22023';
  end if;

  with lines as materialized (
    select s.id as sale_id, s.business_date as day, si.product_id, si.quantity, si.subtotal_millimes as revenue, c.cogs_millimes as cost
    from public.sales s
    join public.sale_items si on si.sale_id = s.id
    left join public.sale_item_costs c on c.sale_item_id = si.id
    where s.owner_id = v_owner and s.status = 'validated' and s.business_date between least(p_from, v_months) and p_to
  ), per_product as (
    select product_id, sum(quantity) as quantity, sum(revenue) as revenue,
           coalesce(sum(quantity) filter (where cost is not null), 0) as known_quantity,
           coalesce(sum(revenue) filter (where cost is not null), 0) as known_revenue, coalesce(sum(cost), 0) as cost
    from lines where day >= p_from group by product_id
  ), named as (
    select pp.*, pd.name, pd.category_id, c.name as category_name, c.sort_order
    from per_product pp join public.products pd on pd.id = pp.product_id join public.categories c on c.id = pd.category_id
  ), purchases as materialized (
    select * from public.purchase_rows(p_from, p_to)
  ), leaving as (
    -- Stock that left without a sale, with the cost of the lots it came from.
    -- A change of unit empties the old unit and counts the new one: not a loss.
    select case when m.type = 'correction' then case when m.quantity_milli < 0 then 'adjust_out' else 'adjust_in' end else m.type end as kind,
           m.quantity_milli, a.cost, a.covered
    from public.stock_movements m
    cross join lateral (
      select coalesce(-sum(al.cost_millimes), 0) as cost, coalesce(-sum(al.quantity_milli) filter (where al.cost_millimes is not null), 0) as covered
      from public.stock_lot_allocations al where al.movement_id = m.id
    ) a
    where m.owner_id = v_owner and m.type in ('loss', 'exit', 'correction') and m.quantity_milli <> 0
      and not (m.type = 'correction' and m.device_id is null and m.reason = 'Changement d''unité')
      and m.occurred_at >= p_from::timestamp at time zone 'Africa/Tunis'
      and m.occurred_at < (p_to + 1)::timestamp at time zone 'Africa/Tunis'
  ), stock_events as (
    select product_id, greatest(day, p_from - 1) as day, sum(cost) as cost, sum(unknown) as unknown
    from (
      select l.product_id, public.tunis_date(coalesce(m.occurred_at, l.created_at)) as day, coalesce(l.total_cost_millimes, 0) as cost,
             case when l.total_cost_millimes is null then l.received_milli else 0 end as unknown
      from public.stock_lots l left join public.stock_movements m on m.id = l.movement_id
      where l.owner_id = v_owner
      union all
      select m.product_id, public.tunis_date(m.occurred_at), coalesce(al.cost_millimes, 0),
             case when al.cost_millimes is null then al.quantity_milli else 0 end
      from public.stock_lot_allocations al join public.stock_movements m on m.id = al.movement_id
      where al.owner_id = v_owner
    ) e
    where day <= p_to
    group by 1, 2
  ), stock_balance as (
    select d.day, pr.product_id,
           sum(coalesce(e.cost, 0)) over w as value, sum(coalesce(e.unknown, 0)) over w as unknown
    from (select distinct product_id from stock_events) pr
    cross join (select g::date as day from generate_series((p_from - 1)::timestamp, p_to::timestamp, interval '1 day') g) d
    left join stock_events e on e.product_id = pr.product_id and e.day = d.day
    window w as (partition by pr.product_id order by d.day)
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'totals', (select jsonb_build_object('revenue', coalesce(sum(revenue), 0), 'sales', count(distinct sale_id), 'items', coalesce(sum(quantity), 0),
        'known_revenue', coalesce(sum(revenue) filter (where cost is not null), 0),
        'known_items', coalesce(sum(quantity) filter (where cost is not null), 0), 'cost', coalesce(sum(cost), 0))
      from lines where day >= p_from),
    'days', (select jsonb_agg(jsonb_build_object('date', g::date, 'revenue', coalesce(x.revenue, 0), 'sales', coalesce(x.sales, 0),
        'known_revenue', coalesce(x.known_revenue, 0), 'cost', coalesce(x.cost, 0),
        'stock_value', greatest(coalesce(b.value, 0), 0), 'stock_unknown', coalesce(b.unknown_products, 0)) order by g)
      from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g
      left join (select day, sum(revenue) as revenue, count(distinct sale_id) as sales, sum(revenue) filter (where cost is not null) as known_revenue,
                        sum(cost) as cost from lines group by day) x on x.day = g::date
      left join (select day, sum(value) as value, count(*) filter (where unknown > 0) as unknown_products from stock_balance group by day) b on b.day = g::date),
    'months', (select jsonb_agg(jsonb_build_object('month', to_char(g, 'YYYY-MM'), 'revenue', coalesce(x.revenue, 0),
        'known_revenue', coalesce(x.known_revenue, 0), 'cost', coalesce(x.cost, 0)) order by g)
      from generate_series(v_months::timestamp, date_trunc('month', p_to::timestamp), interval '1 month') g
      left join (select date_trunc('month', day::timestamp) as month, sum(revenue) as revenue, sum(revenue) filter (where cost is not null) as known_revenue,
                        sum(cost) as cost from lines where day >= v_months group by 1) x on x.month = g),
    'products', (select coalesce(jsonb_agg(jsonb_build_object('id', product_id, 'name', name, 'category', category_name, 'quantity', quantity,
        'revenue', revenue, 'known_quantity', known_quantity, 'known_revenue', known_revenue, 'cost', cost) order by revenue desc, name), '[]') from named),
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('id', category_id, 'name', category_name, 'quantity', quantity, 'revenue', revenue,
        'known_quantity', known_quantity, 'known_revenue', known_revenue, 'cost', cost) order by revenue desc, category_name), '[]')
      from (select category_id, category_name, sum(quantity) as quantity, sum(revenue) as revenue, sum(known_quantity) as known_quantity,
                   sum(known_revenue) as known_revenue, sum(cost) as cost from named group by category_id, category_name) c),
    'purchases', (select jsonb_build_object('count', count(*) filter (where status <> 'cancelled'), 'cost', coalesce(sum(net_cost_millimes), 0),
        'unknown_count', count(*) filter (where unknown_milli > 0)) from purchases),
    'movements', (select jsonb_object_agg(k.kind, (select jsonb_build_object('count', count(*), 'cost', coalesce(sum(l.cost), 0),
        'unknown_count', count(*) filter (where abs(l.quantity_milli) > l.covered)) from leaving l where l.kind = k.kind))
      from (values ('loss'), ('exit'), ('adjust_out'), ('adjust_in')) k (kind))
  ) into v_result;
  return v_result;
end;
$$;

revoke all on function public.search_key(text) from public, anon;
revoke all on function public.purchase_rows(date, date, uuid) from public, anon;
revoke all on function public.purchases_report(jsonb) from public, anon;
revoke all on function public.movements_report(jsonb) from public, anon;
revoke all on function public.stock_report() from public, anon;
revoke all on function public.profit_report(date, date) from public, anon;
grant execute on function public.search_key(text) to authenticated;
grant execute on function public.purchase_rows(date, date, uuid) to authenticated;
grant execute on function public.purchases_report(jsonb) to authenticated;
grant execute on function public.movements_report(jsonb) to authenticated;
grant execute on function public.stock_report() to authenticated;
grant execute on function public.profit_report(date, date) to authenticated;

commit;
