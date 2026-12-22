-- CaféManager — purchase lots and FIFO costing (Phase 15.1)
-- Run after 20261221120000_stock_management.sql (Phase 14), which it needs.
--
-- * stock_lots: one row per quantity that entered the stock (purchase, first
--   count, upward correction), with its own cost and date. A lot's cost never
--   changes; only what remains of it does.
-- * stock_lot_allocations: which lots each movement took from (negative) or
--   gave back to (positive), with the exact cost. Never updated or deleted.
-- * sale_item_costs: the cost of each sale line that used tracked stock,
--   written once with the sale. A separate table, so that nothing read by the
--   sales screens contains a cost.
-- * FIFO order: stock_date (the purchase date when it is known, otherwise the
--   day the quantity was counted or entered), then the order in which the
--   server recorded the lots. Costs are decided when the server records the
--   operation and are never recalculated.
-- * An unknown cost is NULL, never zero. cost_source tells where a known one
--   comes from.
-- * Stock that exists before this migration gets one opening lot per product.
--   Its cost is the purchase price recorded in the stock settings when that
--   price is above zero and the history proves that the unit never changed;
--   otherwise it is unknown.
--   No purchase date is invented. Past sales get no cost.
--   supabase/reports/opening_lots_preview.sql shows the result beforehand.
-- * set_lot_cost completes or corrects the cost of what remains of a lot, by
--   moving it to a new lot: recorded sales and allocations never change.
-- * Everything happens in apply_stock_movement, the single place where a
--   quantity changes, under the per-owner lock and in the caller's
--   transaction. record_sale and cancel_sale are not modified.
-- * For every product: sum of the lots' remaining_milli = quantity_milli.
-- * One transaction: everything below is applied, or nothing is.

begin;

do $$
begin
  if to_regclass('public.stock_movements') is null then
    raise exception 'Appliquez d''abord la migration 20261221120000_stock_management.sql (Phase 14)';
  end if;
end;
$$;

-- No sale or movement can slip in between the copy of the stock and the new rules.
lock table public.product_stock, public.stock_movements in share row exclusive mode;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- Lets the new tables reference a movement together with its owner.
alter table public.stock_movements add constraint stock_movements_id_owner_key unique (id, owner_id);

create table public.stock_lots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  product_id uuid not null,
  -- The movement that brought this quantity in, and its order. Null only for
  -- stock that existed before lots without any movement.
  movement_id uuid unique check (movement_id is not null or source = 'legacy'),
  seq bigint not null,
  -- Place in the FIFO order: stock_date, fifo_seq, seq. fifo_seq = seq, except
  -- for a lot that replaces another one and keeps its place (set_lot_cost).
  stock_date date not null,
  fifo_seq bigint not null,
  replaces_lot_id uuid,
  -- legacy: stock that existed before lots. restored: given back by the
  -- cancellation of a sale older than lots, which has no original lot.
  source text not null check (source in ('purchase', 'opening', 'correction', 'legacy', 'restored')),
  unit text not null,
  -- Null when nobody gave it: opening stock, stock found by a count…
  purchase_date date,
  reference text check (char_length(reference) between 1 and 100),
  received_milli bigint not null check (received_milli > 0),
  remaining_milli bigint not null check (remaining_milli between 0 and received_milli),
  -- The total is exact; the cost of one stock unit is rounded to the millime
  -- when the total was given (1 mL of milk costs less than 2 millimes).
  unit_cost_millimes bigint check (unit_cost_millimes between 0 and 10000000),
  total_cost_millimes bigint check (total_cost_millimes >= 0),
  remaining_cost_millimes bigint check (remaining_cost_millimes between 0 and total_cost_millimes),
  -- entered: typed with the purchase or the count. recorded_price ("prix
  -- enregistré"): price of the stock settings. completed: set_lot_cost.
  cost_source text check (cost_source in ('entered', 'recorded_price', 'completed')),
  status text not null generated always as (case when remaining_milli = 0 then 'exhausted' else 'available' end) stored,
  created_at timestamptz not null default now(),
  unique (id, owner_id),
  unique (owner_id, seq),
  foreign key (product_id, owner_id) references public.products (id, owner_id),
  foreign key (movement_id, owner_id) references public.stock_movements (id, owner_id),
  foreign key (replaces_lot_id, owner_id) references public.stock_lots (id, owner_id),
  -- Unknown cost: all four are null.
  check (num_nulls(unit_cost_millimes, total_cost_millimes, remaining_cost_millimes, cost_source) in (0, 4)),
  check (remaining_milli > 0 or coalesce(remaining_cost_millimes, 0) = 0)
);
-- The lots a sale can take from, in FIFO order.
create index stock_lots_fifo_idx on public.stock_lots (owner_id, product_id, stock_date, fifo_seq, seq) where remaining_milli > 0;
create index stock_lots_product_idx on public.stock_lots (owner_id, product_id, seq desc);

create table public.stock_lot_allocations (
  movement_id uuid not null,
  lot_id uuid not null,
  owner_id uuid not null references auth.users (id) on delete cascade,
  -- Order in which the movement used the lots (1 = first).
  position integer not null check (position > 0),
  -- Signed like stock_movements: negative = taken, positive = given back.
  quantity_milli bigint not null check (quantity_milli <> 0),
  -- Same sign. Null = the lot's cost is unknown.
  cost_millimes bigint,
  created_at timestamptz not null default now(),
  primary key (movement_id, lot_id),
  foreign key (movement_id, owner_id) references public.stock_movements (id, owner_id),
  foreign key (lot_id, owner_id) references public.stock_lots (id, owner_id),
  check (cost_millimes is null or cost_millimes = 0 or sign(cost_millimes) = sign(quantity_milli))
);
create index stock_lot_allocations_lot_idx on public.stock_lot_allocations (lot_id);

-- A sale line without a row here has no known cost: product not tracked, or
-- sale older than lots.
create table public.sale_item_costs (
  sale_item_id uuid primary key references public.sale_items (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  sale_id uuid not null,
  product_id uuid not null,
  -- Its allocations say which lots were used.
  movement_id uuid not null unique,
  quantity integer not null check (quantity > 0),
  consumed_milli bigint not null check (consumed_milli > 0),
  -- Part of consumed_milli whose cost is unknown, and cost of the rest.
  unknown_milli bigint not null check (unknown_milli between 0 and consumed_milli),
  known_cost_millimes bigint not null check (known_cost_millimes >= 0),
  cost_status text not null generated always as (
    case when unknown_milli = 0 then 'complete' when unknown_milli = consumed_milli then 'unknown' else 'partial' end) stored,
  -- Cost of goods sold, and cost of one unit sold (rounded half up): null unless complete.
  cogs_millimes bigint generated always as (case when unknown_milli = 0 then known_cost_millimes end) stored,
  unit_cost_millimes bigint generated always as (
    case when unknown_milli = 0 then (known_cost_millimes * 2 + quantity) / (quantity * 2) end) stored,
  created_at timestamptz not null default now(),
  foreign key (sale_id, owner_id) references public.sales (id, owner_id) on delete cascade,
  foreign key (product_id, owner_id) references public.products (id, owner_id),
  foreign key (movement_id, owner_id) references public.stock_movements (id, owner_id),
  check (unknown_milli < consumed_milli or known_cost_millimes = 0)
);
create index sale_item_costs_sale_idx on public.sale_item_costs (sale_id);
create index sale_item_costs_product_idx on public.sale_item_costs (owner_id, product_id);

-- ---------------------------------------------------------------------------
-- Row Level Security: the owner reads their own rows; nobody writes directly.
-- ---------------------------------------------------------------------------

alter table public.stock_lots enable row level security;
alter table public.stock_lot_allocations enable row level security;
alter table public.sale_item_costs enable row level security;

create policy stock_lots_select on public.stock_lots for select to authenticated
  using (owner_id = (select auth.uid()));
create policy stock_lot_allocations_select on public.stock_lot_allocations for select to authenticated
  using (owner_id = (select auth.uid()));
create policy sale_item_costs_select on public.sale_item_costs for select to authenticated
  using (owner_id = (select auth.uid()));

revoke all on public.stock_lots, public.stock_lot_allocations, public.sale_item_costs from anon, authenticated;
grant select on public.stock_lots, public.stock_lot_allocations, public.sale_item_costs to authenticated;

-- ---------------------------------------------------------------------------
-- Costs are final, even for an administrator (same rule and same exceptions as
-- stock_movements: account deletion, or cafemanager.allow_stock_delete = 'on').
-- ---------------------------------------------------------------------------

create or replace function public.stock_costs_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- What remains of a lot is the only thing that moves (status follows it).
    if tg_table_name = 'stock_lots'
       and to_jsonb(new) - 'remaining_milli' - 'remaining_cost_millimes' - 'status'
         = to_jsonb(old) - 'remaining_milli' - 'remaining_cost_millimes' - 'status' then
      return new;
    end if;
    raise exception 'Un coût d''achat enregistré ne peut pas être modifié' using errcode = '55000';
  end if;
  if exists (select 1 from auth.users where id = old.owner_id)
     and coalesce(current_setting('cafemanager.allow_stock_delete', true), '') <> 'on' then
    raise exception 'Un coût d''achat enregistré ne peut pas être supprimé' using errcode = '55000';
  end if;
  return old;
end;
$$;

create trigger stock_lots_guard before update or delete on public.stock_lots
  for each row execute function public.stock_costs_guard();
create trigger stock_lot_allocations_guard before update or delete on public.stock_lot_allocations
  for each row execute function public.stock_costs_guard();
create trigger sale_item_costs_guard before update or delete on public.sale_item_costs
  for each row execute function public.stock_costs_guard();

-- ---------------------------------------------------------------------------
-- Stock that already exists: one opening lot per product. The recorded price is
-- its cost only when the history proves that the unit never changed (the price
-- could still be the one of the old unit) and the price is above zero (zero may
-- mean "not filled in"). Anything else, an incomplete history included, is an
-- unknown cost: it never stops the migration.
-- Date: the last count; without one, the oldest movement; without any movement,
-- the day the stock settings were created. Never a purchase date.
-- ---------------------------------------------------------------------------

insert into public.stock_lots (owner_id, product_id, movement_id, seq, stock_date, fifo_seq, source, unit, received_milli, remaining_milli,
                               unit_cost_millimes, total_cost_millimes, remaining_cost_millimes, cost_source)
select st.owner_id, st.product_id, o.id, o.lot_seq, public.tunis_date(coalesce(o.occurred_at, st.created_at)), o.lot_seq, 'legacy', st.unit,
       st.quantity_milli, st.quantity_milli, c.unit_cost, c.total_cost, c.total_cost, case when k.known then 'recorded_price' end
from public.product_stock st
join (
  -- Without a movement, the lot takes a number below those of the movements (0, -1…).
  select s.product_id, f.id, f.occurred_at, coalesce(f.seq, 1 - row_number() over (partition by s.owner_id, f.id is null order by s.created_at, s.product_id)) as lot_seq
  from public.product_stock s
  left join lateral (
    select sm.id, sm.seq, sm.occurred_at from public.stock_movements sm
    where sm.product_id = s.product_id
    order by sm.type = 'initial' desc, case when sm.type = 'initial' then -sm.seq else sm.seq end
    limit 1
  ) f on true
) o on o.product_id = st.product_id
-- <opening-lot-rule> (same text in the migration and in the report; npm run test:db compares them)
cross join lateral (
  -- Every movement keeps the unit it was recorded in. No movement: other_unit
  -- is null or false and complete is false.
  select bool_or(m.unit <> st.unit) as other_unit,
         count(*) filter (where m.type = 'initial') = 1
           and bool_and(m.before_milli = m.previous_after and (m.type = 'initial' or not m.is_first))
           and (array_agg(m.after_milli order by m.seq desc))[1] = st.quantity_milli as complete
  from (
    select sm.seq, sm.type, sm.unit, sm.before_milli, sm.after_milli,
           lag(sm.after_milli, 1, 0::bigint) over (order by sm.seq) as previous_after,
           row_number() over (order by sm.seq) = 1 as is_first
    from public.stock_movements sm where sm.product_id = st.product_id
  ) m
) h
cross join lateral (
  select coalesce(st.quantity_milli > 0 and st.purchase_price_millimes > 0 and h.complete and not h.other_unit, false) as known
) k
-- </opening-lot-rule>
cross join lateral (
  select case when k.known then st.purchase_price_millimes end as unit_cost,
         case when k.known then round(st.quantity_milli::numeric * st.purchase_price_millimes / 1000)::bigint end as total_cost
) c
where st.quantity_milli > 0;

do $$
begin
  if exists (
    select 1 from public.product_stock st
    where st.quantity_milli <> (select coalesce(sum(l.remaining_milli), 0) from public.stock_lots l where l.product_id = st.product_id)
  ) then
    raise exception 'Migration annulée : le stock existant ne correspond pas à ses lots';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Helpers (not callable by clients)
-- ---------------------------------------------------------------------------

-- Cost typed with an entry or a first count: "unit_cost_millimes" (one stock
-- unit) or "total_cost_millimes" (the whole quantity, exact for g and mL).
-- Neither = unknown (both null). 0 is accepted only when it is sent: free goods.
create or replace function public.stock_cost_input(p jsonb, p_quantity bigint, out unit_cost bigint, out total_cost bigint)
language plpgsql
immutable
set search_path = ''
as $$
begin
  unit_cost := (p ->> 'unit_cost_millimes')::bigint;
  total_cost := (p ->> 'total_cost_millimes')::bigint;
  if unit_cost is null and total_cost is null then
    return;
  end if;
  if unit_cost is not null and total_cost is not null then
    raise exception 'Indiquez le prix d''achat unitaire ou le montant total, pas les deux' using errcode = '22023';
  end if;
  if coalesce(p_quantity, 0) <= 0 then
    raise exception 'Un coût d''achat demande une quantité' using errcode = '22023';
  end if;
  if unit_cost is not null then
    if unit_cost not between 0 and 10000000 then
      raise exception 'Prix d''achat invalide' using errcode = '22023';
    end if;
    total_cost := round(p_quantity::numeric * unit_cost / 1000);
  else
    if total_cost < 0 or round(total_cost::numeric * 1000 / p_quantity) > 10000000 then
      raise exception 'Prix d''achat invalide' using errcode = '22023';
    end if;
    unit_cost := round(total_cost::numeric * 1000 / p_quantity);
  end if;
end;
$$;

-- The only place where a quantity changes: one journal line, the new quantity
-- and the lots, together. The caller holds the per-owner lock.
-- Dropped first: adding parameters would create a second function beside it.
drop function public.apply_stock_movement(uuid, uuid, uuid, text, bigint, text, uuid, text, timestamptz);

create function public.apply_stock_movement(
  p_id uuid,
  p_owner uuid,
  p_product uuid,
  p_type text,
  p_quantity bigint,
  p_reason text,
  p_sale uuid,
  p_device text,
  p_occurred_at timestamptz,
  p_unit_cost bigint default null,
  p_total_cost bigint default null,
  p_purchase_date date default null,
  p_reference text default null,
  p_cost_source text default 'entered'
)
returns public.stock_movements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stock public.product_stock;
  v_name text;
  v_seq bigint;
  v_movement public.stock_movements;
  v_lot record;
  v_left bigint;
  v_take bigint;
  v_cost bigint;
  v_position integer := 0;
  v_unknown bigint := 0;
  v_known_cost bigint := 0;
  v_unit_cost bigint := p_unit_cost;
  v_total_cost bigint := p_total_cost;
  v_cost_source text := p_cost_source;
begin
  select * into strict v_stock from public.product_stock
  where product_id = p_product and owner_id = p_owner for update;
  select name into strict v_name from public.products where id = p_product and owner_id = p_owner;
  select coalesce(max(seq), 0) + 1 into v_seq from public.stock_movements where owner_id = p_owner;

  insert into public.stock_movements (id, owner_id, seq, product_id, product_name_snapshot, type, unit,
    quantity_milli, before_milli, after_milli, reason, sale_id, created_by, device_id, occurred_at)
  values (p_id, p_owner, v_seq, p_product, btrim(v_name), p_type, v_stock.unit,
    p_quantity, v_stock.quantity_milli, v_stock.quantity_milli + p_quantity,
    nullif(btrim(p_reason), ''), p_sale, p_owner, p_device, p_occurred_at)
  returning * into v_movement;

  update public.product_stock set quantity_milli = v_movement.after_milli where product_id = p_product;

  if p_quantity < 0 then
    -- First in, first out.
    v_left := -p_quantity;
    for v_lot in
      select id, remaining_milli, remaining_cost_millimes from public.stock_lots
      where owner_id = p_owner and product_id = p_product and remaining_milli > 0
      order by stock_date, fifo_seq, seq
      for update
    loop
      v_take := least(v_left, v_lot.remaining_milli);
      -- Share of the lot's remaining cost, rounded half up. The last units take
      -- all that is left, so a lot's cost is always fully distributed. Null stays null.
      v_cost := case when v_take = v_lot.remaining_milli then v_lot.remaining_cost_millimes
                     else round(v_lot.remaining_cost_millimes::numeric * v_take / v_lot.remaining_milli) end;
      update public.stock_lots
      set remaining_milli = remaining_milli - v_take, remaining_cost_millimes = remaining_cost_millimes - v_cost
      where id = v_lot.id;
      v_position := v_position + 1;
      insert into public.stock_lot_allocations (movement_id, lot_id, owner_id, position, quantity_milli, cost_millimes)
      values (p_id, v_lot.id, p_owner, v_position, -v_take, -v_cost);
      if v_cost is null then
        v_unknown := v_unknown + v_take;
      else
        v_known_cost := v_known_cost + v_cost;
      end if;
      v_left := v_left - v_take;
      exit when v_left = 0;
    end loop;
    if v_left > 0 then
      raise exception 'Lots de stock incohérents pour « % »', v_name using errcode = 'XX001';
    end if;

    if p_type = 'sale' then
      insert into public.sale_item_costs (sale_item_id, owner_id, sale_id, product_id, movement_id, quantity,
                                          consumed_milli, unknown_milli, known_cost_millimes)
      select si.id, p_owner, p_sale, p_product, p_id, si.quantity, -p_quantity, v_unknown, v_known_cost
      from public.sale_items si
      where si.sale_id = p_sale and si.product_id = p_product and si.owner_id = p_owner;
    end if;

  elsif p_quantity > 0 then
    if p_type = 'sale_cancel' then
      -- Back to the lots this very sale took from, with the same costs.
      v_left := p_quantity;
      for v_lot in
        select a.lot_id, -a.quantity_milli as quantity, -a.cost_millimes as cost, a.position
        from public.stock_movements m
        join public.stock_lot_allocations a on a.movement_id = m.id
        where m.sale_id = p_sale and m.product_id = p_product and m.owner_id = p_owner and m.type = 'sale'
        order by a.position
      loop
        update public.stock_lots
        set remaining_milli = remaining_milli + v_lot.quantity, remaining_cost_millimes = remaining_cost_millimes + v_lot.cost
        where id = v_lot.lot_id;
        insert into public.stock_lot_allocations (movement_id, lot_id, owner_id, position, quantity_milli, cost_millimes)
        values (p_id, v_lot.lot_id, p_owner, v_lot.position, v_lot.quantity, v_lot.cost);
        v_left := v_left - v_lot.quantity;
      end loop;
      if v_left = 0 then
        return v_movement;
      elsif v_left <> p_quantity then
        raise exception 'Lots de stock incohérents pour « % »', v_name using errcode = 'XX001';
      end if;
      -- Sale older than lots: no original lot. Its quantity belonged to the stock that
      -- became the opening lot, so it comes back as a lot with the same cost, or unknown.
      select unit_cost_millimes, round(p_quantity::numeric * unit_cost_millimes / 1000), cost_source
      into v_unit_cost, v_total_cost, v_cost_source
      from public.stock_lots
      where owner_id = p_owner and product_id = p_product and source = 'legacy' and replaces_lot_id is null;
    end if;

    insert into public.stock_lots (owner_id, product_id, movement_id, seq, stock_date, fifo_seq, source, unit, purchase_date, reference,
      received_milli, remaining_milli, unit_cost_millimes, total_cost_millimes, remaining_cost_millimes, cost_source)
    values (p_owner, p_product, p_id, v_seq, coalesce(p_purchase_date, public.tunis_date(p_occurred_at)), v_seq,
      case p_type when 'entry' then 'purchase' when 'initial' then 'opening' when 'sale_cancel' then 'restored' else 'correction' end,
      v_stock.unit, p_purchase_date, p_reference,
      p_quantity, p_quantity, v_unit_cost, v_total_cost, v_total_cost, case when v_total_cost is not null then v_cost_source end);
  end if;

  return v_movement;
end;
$$;

-- ---------------------------------------------------------------------------
-- configure_stock: same rules as Phase 14. Added, both optional: the cost of
-- the counted stock ("unit_cost_millimes" or "total_cost_millimes"), when
-- tracking starts or the unit changes. When tracking starts without one, a
-- "purchase_price_millimes" above zero typed with the count is the cost of the
-- counted stock ("prix enregistré"). Not when the unit changes: the form keeps
-- the price of the old unit. Changing the price later changes no lot.
-- ---------------------------------------------------------------------------

create or replace function public.configure_stock(p jsonb)
returns public.product_stock
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_id uuid := (p ->> 'id')::uuid;
  v_product uuid := (p ->> 'product_id')::uuid;
  v_tracking boolean := (p ->> 'tracking')::boolean;
  v_unit text := p ->> 'unit';
  v_min bigint := coalesce((p ->> 'min_milli')::bigint, 0);
  v_per_sale bigint := coalesce((p ->> 'per_sale_milli')::bigint, 1000);
  v_price bigint := (p ->> 'purchase_price_millimes')::bigint;
  v_quantity bigint := (p ->> 'quantity_milli')::bigint;
  v_stock public.product_stock;
  v_exists boolean;
  v_restart boolean;
  v_new_unit boolean;
  v_cost record;
  v_cost_source text := 'entered';
begin
  if v_owner is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;
  if v_id is null or v_product is null or v_tracking is null then
    raise exception 'Réglages de stock incomplets' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 0));

  if not exists (select 1 from public.products where id = v_product and owner_id = v_owner) then
    raise exception 'Produit inconnu' using errcode = '23503';
  end if;
  select * into v_stock from public.product_stock where product_id = v_product for update;
  v_exists := found;

  -- The same request sent again (lost answer): already done.
  if exists (select 1 from public.stock_movements where id = v_id) then
    if v_exists and exists (select 1 from public.stock_movements
                            where id = v_id and owner_id = v_owner and product_id = v_product) then
      return v_stock;
    end if;
    raise exception 'Identifiant de mouvement déjà utilisé' using errcode = '23505';
  end if;

  if not v_tracking then
    -- Pause: settings, quantity and history are kept; sales no longer touch the stock.
    if v_exists then
      update public.product_stock set tracking = false where product_id = v_product returning * into v_stock;
      return v_stock;
    end if;
    raise exception 'Le stock de ce produit n''est pas suivi' using errcode = 'P0001', hint = 'stock_untracked';
  end if;

  if v_unit is null or v_unit not in ('piece', 'kg', 'g', 'l', 'ml', 'bottle', 'packet', 'box') then
    raise exception 'Unité de stock invalide' using errcode = '22023';
  end if;
  if v_min not between 0 and 1000000000000 or v_per_sale not between 1 and 1000000000
     or coalesce(v_price, 0) not between 0 and 10000000
     or coalesce(v_quantity, 0) not between 0 and 1000000000000 then
    raise exception 'Valeur de stock invalide' using errcode = '22023';
  end if;
  if v_unit not in ('kg', 'g', 'l', 'ml')
     and (v_min % 1000 <> 0 or v_per_sale % 1000 <> 0 or coalesce(v_quantity, 0) % 1000 <> 0) then
    raise exception 'Cette unité n''accepte que des quantités entières' using errcode = '22023';
  end if;

  v_restart := v_exists and not v_stock.tracking;
  v_new_unit := v_exists and v_stock.unit <> v_unit;
  if (not v_exists or v_restart or v_new_unit) and v_quantity is null then
    raise exception 'Indiquez la quantité comptée' using errcode = '22023';
  end if;
  if v_exists and not v_restart and not v_new_unit and v_quantity is not null then
    raise exception 'Le stock de ce produit est déjà suivi : utilisez une correction pour changer sa quantité'
      using errcode = 'P0001', hint = 'stock_conflict';
  end if;

  -- A cost belongs to a stock counted from zero: first activation or new unit.
  select * into v_cost from public.stock_cost_input(p, v_quantity);
  if v_cost.total_cost is not null and v_exists and not v_new_unit then
    raise exception 'Le coût d''achat se saisit avec le premier comptage ou avec une entrée de stock' using errcode = '22023';
  end if;

  if not v_exists then
    if v_cost.total_cost is null and v_price > 0 and v_quantity > 0 then
      v_cost.unit_cost := v_price;
      v_cost.total_cost := round(v_quantity::numeric * v_price / 1000);
      v_cost_source := 'recorded_price';
    end if;
    insert into public.product_stock (product_id, owner_id, tracking, unit, quantity_milli, min_milli,
                                      per_sale_milli, purchase_price_millimes)
    values (v_product, v_owner, true, v_unit, 0, v_min, v_per_sale, v_price);
    perform public.apply_stock_movement(v_id, v_owner, v_product, 'initial', v_quantity, 'Stock initial', null, null, now(),
      v_cost.unit_cost, v_cost.total_cost, null, null, v_cost_source);
  elsif v_new_unit then
    -- The old unit goes to zero, then the new unit starts from the counted quantity.
    if v_stock.quantity_milli > 0 then
      perform public.apply_stock_movement(gen_random_uuid(), v_owner, v_product, 'correction',
        -v_stock.quantity_milli, 'Changement d''unité', null, null, now());
    end if;
    update public.product_stock
    set tracking = true, unit = v_unit, min_milli = v_min, per_sale_milli = v_per_sale, purchase_price_millimes = v_price
    where product_id = v_product;
    perform public.apply_stock_movement(v_id, v_owner, v_product, 'initial', v_quantity, 'Nouvelle unité', null, null, now(),
      v_cost.unit_cost, v_cost.total_cost);
  else
    update public.product_stock
    set tracking = true, min_milli = v_min, per_sale_milli = v_per_sale, purchase_price_millimes = v_price
    where product_id = v_product;
    if v_restart then
      perform public.apply_stock_movement(v_id, v_owner, v_product, 'correction',
        v_quantity - v_stock.quantity_milli, 'Reprise du suivi', null, null, now());
    end if;
  end if;

  select * into v_stock from public.product_stock where product_id = v_product;
  return v_stock;
end;
$$;

-- ---------------------------------------------------------------------------
-- record_stock_movement: same rules as Phase 14. Added, for an entry only and
-- all optional: "unit_cost_millimes" or "total_cost_millimes", "purchase_date"
-- (left empty when
-- it is not given: the lot is then ordered by the day of the entry) and "reference" (invoice, delivery note…).
-- App versions that do not send them record a lot of unknown cost.
-- ---------------------------------------------------------------------------

create or replace function public.record_stock_movement(p jsonb)
returns public.stock_movements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_id uuid := (p ->> 'id')::uuid;
  v_product uuid := (p ->> 'product_id')::uuid;
  v_type text := p ->> 'type';
  v_quantity bigint := (p ->> 'quantity_milli')::bigint;
  v_expected bigint := (p ->> 'expected_milli')::bigint;
  v_reason text := nullif(btrim(p ->> 'reason'), '');
  v_at timestamptz := coalesce((p ->> 'occurred_at')::timestamptz, now());
  v_existing public.stock_movements;
  v_stock public.product_stock;
  v_name text;
  v_change bigint;
  v_cost record;
  v_purchase_date date := (p ->> 'purchase_date')::date;
  v_reference text := nullif(btrim(p ->> 'reference'), '');
begin
  if v_owner is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;
  if v_id is null then
    raise exception 'Identifiant de mouvement manquant' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 0));

  select * into v_existing from public.stock_movements where id = v_id;
  if found then
    if v_existing.owner_id <> v_owner then
      raise exception 'Identifiant de mouvement déjà utilisé' using errcode = '23505';
    end if;
    return v_existing; -- idempotent retry
  end if;

  if v_type is null or v_type not in ('entry', 'exit', 'correction') then
    raise exception 'Type de mouvement invalide' using errcode = '22023';
  end if;
  if v_quantity is null or v_quantity > 1000000000000 or v_quantity < 0
     or (v_type <> 'correction' and v_quantity = 0) then
    raise exception 'Quantité invalide' using errcode = '22023';
  end if;
  if char_length(v_reason) > 200 then
    raise exception 'Le motif ne doit pas dépasser 200 caractères' using errcode = '22023';
  end if;
  if v_at > now() + interval '10 minutes' then
    raise exception 'Date du mouvement dans le futur : vérifiez l''heure de l''appareil' using errcode = '22023';
  end if;

  if v_type <> 'entry' and (p ->> 'unit_cost_millimes' is not null or p ->> 'total_cost_millimes' is not null
                            or v_purchase_date is not null or v_reference is not null) then
    raise exception 'Seule une entrée de stock peut porter un achat' using errcode = '22023';
  end if;
  if v_purchase_date > public.tunis_date(greatest(v_at, now())) then
    raise exception 'La date d''achat ne peut pas être dans le futur' using errcode = '22023';
  end if;
  if v_purchase_date < date '2000-01-01' then
    raise exception 'Date d''achat invalide' using errcode = '22023';
  end if;
  if char_length(v_reference) > 100 then
    raise exception 'La référence d''achat ne doit pas dépasser 100 caractères' using errcode = '22023';
  end if;
  select * into v_cost from public.stock_cost_input(p, v_quantity);

  select name into v_name from public.products where id = v_product and owner_id = v_owner;
  if not found then
    raise exception 'Produit inconnu' using errcode = '23503';
  end if;
  select * into v_stock from public.product_stock where product_id = v_product for update;
  if not found or not v_stock.tracking then
    raise exception 'Le stock de « % » n''est pas suivi', v_name using errcode = 'P0001', hint = 'stock_untracked';
  end if;
  if (p ->> 'unit') is distinct from v_stock.unit then
    raise exception 'L''unité de stock de « % » a changé', v_name using errcode = 'P0001', hint = 'stock_unit';
  end if;
  if v_stock.unit not in ('kg', 'g', 'l', 'ml') and v_quantity % 1000 <> 0 then
    raise exception 'Cette unité n''accepte que des quantités entières' using errcode = '22023';
  end if;

  if v_type = 'entry' then
    v_change := v_quantity;
    if v_stock.quantity_milli + v_change > 1000000000000 then
      raise exception 'Quantité invalide' using errcode = '22023';
    end if;
  elsif v_type = 'exit' then
    v_change := -v_quantity;
    if v_stock.quantity_milli < v_quantity then
      raise exception 'Stock insuffisant pour « % » (disponible : %, à retirer : %)', v_name,
        public.stock_label(v_stock.quantity_milli, v_stock.unit), public.stock_label(v_quantity, v_stock.unit)
        using errcode = 'P0001', hint = 'stock_insufficient';
    end if;
  else
    if v_expected is null then
      raise exception 'Correction incomplète : stock constaté manquant' using errcode = '22023';
    end if;
    if v_expected <> v_stock.quantity_milli then
      raise exception 'Le stock de « % » a changé depuis votre comptage (sur le serveur : %, sur votre appareil : %)', v_name,
        public.stock_label(v_stock.quantity_milli, v_stock.unit), public.stock_label(v_expected, v_stock.unit)
        using errcode = 'P0001', hint = 'stock_conflict';
    end if;
    v_change := v_quantity - v_stock.quantity_milli;
  end if;

  return public.apply_stock_movement(v_id, v_owner, v_product, v_type, v_change, v_reason, null, p ->> 'device_id', v_at,
    v_cost.unit_cost, v_cost.total_cost, v_purchase_date, v_reference);
end;
$$;

-- ---------------------------------------------------------------------------
-- set_lot_cost: completes an unknown cost, or corrects a wrong one, for what
-- remains of a lot. Idempotent on the id.
-- p = { "id": uuid, "lot_id": uuid, "remaining_milli": int (what the owner saw),
--       "unit_cost_millimes": int | "total_cost_millimes": int (of what remains) }
-- What remains moves to a new lot that has the new cost and the same place in
-- the FIFO order, through a movement of quantity zero. The old lot, its
-- allocations and the cost of past sales are not touched; a sale cancelled
-- later still gives back to the lot it took from.
-- ---------------------------------------------------------------------------

create function public.set_lot_cost(p jsonb)
returns public.stock_lots
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_id uuid := (p ->> 'id')::uuid;
  v_seen bigint := (p ->> 'remaining_milli')::bigint;
  v_old public.stock_lots;
  v_new public.stock_lots;
  v_movement public.stock_movements;
  v_cost record;
begin
  if v_owner is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;
  if v_id is null or v_seen is null then
    raise exception 'Correction de coût incomplète' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 0));

  if exists (select 1 from public.stock_movements where id = v_id) then
    select * into v_new from public.stock_lots
    where movement_id = v_id and owner_id = v_owner and replaces_lot_id = (p ->> 'lot_id')::uuid;
    if found then
      return v_new; -- idempotent retry
    end if;
    raise exception 'Identifiant de mouvement déjà utilisé' using errcode = '23505';
  end if;

  select * into v_old from public.stock_lots where id = (p ->> 'lot_id')::uuid and owner_id = v_owner for update;
  if not found then
    raise exception 'Lot introuvable' using errcode = 'P0002';
  end if;
  if v_old.remaining_milli = 0 or v_old.remaining_milli <> v_seen then
    raise exception 'La quantité restante de ce lot a changé (sur le serveur : %)', public.stock_label(v_old.remaining_milli, v_old.unit)
      using errcode = 'P0001', hint = 'stock_conflict';
  end if;
  select * into v_cost from public.stock_cost_input(p, v_old.remaining_milli);
  if v_cost.total_cost is null then
    raise exception 'Indiquez le coût d''achat' using errcode = '22023';
  end if;

  v_movement := public.apply_stock_movement(v_id, v_owner, v_old.product_id, 'correction', 0,
    case when v_old.cost_source is null then 'Coût d''achat complété' else 'Coût d''achat corrigé' end, null, null, now());

  insert into public.stock_lots (owner_id, product_id, movement_id, seq, stock_date, fifo_seq, replaces_lot_id, source, unit, purchase_date,
    reference, received_milli, remaining_milli, unit_cost_millimes, total_cost_millimes, remaining_cost_millimes, cost_source)
  values (v_owner, v_old.product_id, v_id, v_movement.seq, v_old.stock_date, v_old.fifo_seq, v_old.id, v_old.source, v_old.unit, v_old.purchase_date,
    v_old.reference, v_old.remaining_milli, v_old.remaining_milli, v_cost.unit_cost, v_cost.total_cost, v_cost.total_cost, 'completed')
  returning * into v_new;

  insert into public.stock_lot_allocations (movement_id, lot_id, owner_id, position, quantity_milli, cost_millimes)
  values (v_id, v_old.id, v_owner, 1, -v_old.remaining_milli, -v_old.remaining_cost_millimes);
  update public.stock_lots
  set remaining_milli = 0, remaining_cost_millimes = case when total_cost_millimes is not null then 0 end
  where id = v_old.id;
  return v_new;
end;
$$;

revoke all on function public.stock_costs_guard() from public, anon, authenticated;
revoke all on function public.stock_cost_input(jsonb, bigint) from public, anon, authenticated;
revoke all on function public.apply_stock_movement(uuid, uuid, uuid, text, bigint, text, uuid, text, timestamptz, bigint, bigint, date, text, text)
  from public, anon, authenticated;
revoke all on function public.configure_stock(jsonb) from public, anon;
revoke all on function public.record_stock_movement(jsonb) from public, anon;
revoke all on function public.set_lot_cost(jsonb) from public, anon;
grant execute on function public.configure_stock(jsonb) to authenticated;
grant execute on function public.record_stock_movement(jsonb) to authenticated;
grant execute on function public.set_lot_cost(jsonb) to authenticated;

commit;
