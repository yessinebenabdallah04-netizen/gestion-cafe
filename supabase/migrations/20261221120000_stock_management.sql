-- CaféManager — stock management (Phase 14)
-- Run after 20261211180000_sales_history.sql.
--
-- * Adds two tables; no existing table, row or column is changed. A product
--   without a product_stock row is simply not tracked: it is sold exactly as
--   before. No quantity is ever invented: a product enters stock tracking only
--   when the owner activates it with a counted quantity (configure_stock).
-- * Quantities are integers in thousandths of the unit (1 piece = 1000,
--   0.250 kg = 250), like money in millimes: exact, no floating point.
-- * stock_movements is the journal: every change of a quantity adds one line
--   with the quantity before and after. Lines are never updated or deleted
--   (trigger). product_stock.quantity_milli always equals the last line.
-- * Clients only read both tables. Quantities change through security-definer
--   functions, under the per-owner lock already shared by record_sale,
--   cancel_sale and close_day, so stock and sales can never disagree:
--     configure_stock        activate / deactivate tracking, settings, count
--     record_stock_movement  entry, exit, correction (idempotent on its id)
--     record_sale            checks and deducts the stock with the sale
--     cancel_sale            gives back exactly what the sale deducted, once
-- * Refusals about stock use errcode P0001 with a French message (understood
--   by app versions older than Phase 14 too) and a hint for the app:
--   stock_insufficient, stock_conflict, stock_unit, stock_untracked.
-- * One transaction: everything below is applied, or nothing is.

begin;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.product_stock (
  product_id uuid primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  tracking boolean not null default true,
  unit text not null check (unit in ('piece', 'kg', 'g', 'l', 'ml', 'bottle', 'packet', 'box')),
  quantity_milli bigint not null check (quantity_milli between 0 and 1000000000000),
  min_milli bigint not null default 0 check (min_milli between 0 and 1000000000000),
  -- Stock used by one unit sold (1000 = one piece, 7000 with unit g = 7 g of coffee per cup).
  per_sale_milli bigint not null default 1000 check (per_sale_milli between 1 and 1000000000),
  -- Purchase price of one stock unit, optional.
  purchase_price_millimes bigint check (purchase_price_millimes between 0 and 10000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (product_id, owner_id) references public.products (id, owner_id) on delete cascade,
  -- Pieces, bottles, packets and boxes are whole.
  constraint product_stock_whole_units check (
    unit in ('kg', 'g', 'l', 'ml')
    or (quantity_milli % 1000 = 0 and min_milli % 1000 = 0 and per_sale_milli % 1000 = 0)
  )
);
create index product_stock_owner_idx on public.product_stock (owner_id);

create table public.stock_movements (
  -- Generated on the device for manual movements: idempotency key, like sales.
  id uuid primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  -- Order in which the server applied the movements of this owner.
  seq bigint not null,
  product_id uuid not null,
  product_name_snapshot text not null check (char_length(product_name_snapshot) between 1 and 80),
  type text not null check (type in ('initial', 'entry', 'exit', 'correction', 'sale', 'sale_cancel')),
  unit text not null,
  -- Signed change; before + change = after.
  quantity_milli bigint not null,
  before_milli bigint not null check (before_milli >= 0),
  after_milli bigint not null check (after_milli >= 0),
  reason text check (reason is null or char_length(reason) between 1 and 200),
  sale_id uuid,
  -- Who made it (the owner today).
  created_by uuid not null,
  device_id text check (device_id is null or char_length(device_id) <= 100),
  -- When it happened (device time for offline movements) and when the server recorded it.
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (owner_id, seq),
  -- "no action", not "cascade": a product with movements cannot be deleted.
  foreign key (product_id, owner_id) references public.products (id, owner_id),
  foreign key (sale_id, owner_id) references public.sales (id, owner_id),
  check (after_milli = before_milli + quantity_milli),
  check ((type in ('sale', 'sale_cancel')) = (sale_id is not null)),
  check (case type
    when 'entry' then quantity_milli > 0
    when 'exit' then quantity_milli < 0
    when 'sale' then quantity_milli < 0
    when 'initial' then quantity_milli >= 0
    when 'sale_cancel' then quantity_milli >= 0
    else true end)
);
-- A sale deducts a product once, and is given back once.
create unique index stock_movements_sale_once on public.stock_movements (sale_id, product_id, type)
  where sale_id is not null;
create index stock_movements_product_idx on public.stock_movements (owner_id, product_id, seq desc);

create trigger product_stock_updated_at before update on public.product_stock
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security: the owner reads their own rows; nobody writes directly.
-- ---------------------------------------------------------------------------

alter table public.product_stock enable row level security;
alter table public.stock_movements enable row level security;

create policy product_stock_select on public.product_stock for select to authenticated
  using (owner_id = (select auth.uid()));
create policy stock_movements_select on public.stock_movements for select to authenticated
  using (owner_id = (select auth.uid()));

revoke all on public.product_stock, public.stock_movements from anon, authenticated;
grant select on public.product_stock, public.stock_movements to authenticated;

-- ---------------------------------------------------------------------------
-- The journal is final (same rule as daily closings): no update; no delete,
-- except when the owner's account is deleted or when an administrator sets
-- cafemanager.allow_stock_delete = 'on' in the SQL editor.
-- ---------------------------------------------------------------------------

create or replace function public.stock_movements_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'Un mouvement de stock ne peut pas être modifié' using errcode = '55000';
  end if;
  if exists (select 1 from auth.users where id = old.owner_id)
     and coalesce(current_setting('cafemanager.allow_stock_delete', true), '') <> 'on' then
    raise exception 'Un mouvement de stock ne peut pas être supprimé' using errcode = '55000';
  end if;
  return old;
end;
$$;

create trigger stock_movements_guard
  before update or delete on public.stock_movements
  for each row execute function public.stock_movements_guard();

-- ---------------------------------------------------------------------------
-- Helpers (not callable by clients)
-- ---------------------------------------------------------------------------

-- "2,5 kg", "3 pièces": quantities in the server's French messages.
create or replace function public.stock_label(p_milli bigint, p_unit text)
returns text
language sql
immutable
set search_path = ''
as $$
  select replace(trim(trailing '.' from trim(trailing '0' from (p_milli::numeric / 1000)::numeric(20, 3)::text)), '.', ',') || ' ' ||
    case p_unit
      when 'piece' then case when p_milli >= 2000 then 'pièces' else 'pièce' end
      when 'bottle' then case when p_milli >= 2000 then 'bouteilles' else 'bouteille' end
      when 'packet' then case when p_milli >= 2000 then 'paquets' else 'paquet' end
      when 'box' then case when p_milli >= 2000 then 'cartons' else 'carton' end
      when 'l' then 'L' when 'ml' then 'mL'
      else p_unit end
$$;

-- The only place where a quantity changes: one journal line + the new quantity.
-- The caller holds the per-owner lock.
create or replace function public.apply_stock_movement(
  p_id uuid,
  p_owner uuid,
  p_product uuid,
  p_type text,
  p_quantity bigint,
  p_reason text,
  p_sale uuid,
  p_device text,
  p_occurred_at timestamptz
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
  return v_movement;
end;
$$;

-- ---------------------------------------------------------------------------
-- configure_stock: tracking on / off and settings, for one product.
-- p = { "id": uuid (idempotency key of the count), "product_id": uuid,
--       "tracking": bool, "unit": text, "min_milli": int,
--       "per_sale_milli": int, "purchase_price_millimes": int | null,
--       "quantity_milli": int | null }
-- quantity_milli (the counted stock) is required to start tracking, to start
-- it again after a pause (the old quantity is stale) and to change the unit
-- (the old quantity has no meaning in the new unit). Otherwise it must be
-- absent: a quantity changes only through movements.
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

  if not v_exists then
    insert into public.product_stock (product_id, owner_id, tracking, unit, quantity_milli, min_milli,
                                      per_sale_milli, purchase_price_millimes)
    values (v_product, v_owner, true, v_unit, 0, v_min, v_per_sale, v_price);
    perform public.apply_stock_movement(v_id, v_owner, v_product, 'initial', v_quantity, 'Stock initial', null, null, now());
  elsif v_new_unit then
    -- The old unit goes to zero, then the new unit starts from the counted quantity.
    if v_stock.quantity_milli > 0 then
      perform public.apply_stock_movement(gen_random_uuid(), v_owner, v_product, 'correction',
        -v_stock.quantity_milli, 'Changement d''unité', null, null, now());
    end if;
    update public.product_stock
    set tracking = true, unit = v_unit, min_milli = v_min, per_sale_milli = v_per_sale, purchase_price_millimes = v_price
    where product_id = v_product;
    perform public.apply_stock_movement(v_id, v_owner, v_product, 'initial', v_quantity, 'Nouvelle unité', null, null, now());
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
-- record_stock_movement: entry, exit or correction. Idempotent on the id.
-- p = { "id": uuid, "product_id": uuid, "type": "entry" | "exit" | "correction",
--       "unit": text, "quantity_milli": int, "expected_milli": int (correction),
--       "reason": text?, "occurred_at": timestamptz?, "device_id": text? }
-- entry / exit: quantity_milli is the amount added / removed (relative, so it
-- never overwrites another change). correction: quantity_milli is the counted
-- stock and expected_milli the stock the owner saw when counting; if the
-- server's stock is different, something happened meanwhile and the correction
-- is refused instead of silently erasing it.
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

  return public.apply_stock_movement(v_id, v_owner, v_product, v_type, v_change, v_reason, null, p ->> 'device_id', v_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- record_sale: same rules as before (Phase 6). Added:
--   * the per-owner lock is taken before looking for an existing sale, so two
--     simultaneous requests with the same id give the same sale to both;
--   * tracked products are checked, then deducted, in the sale's transaction:
--     the sale and its stock movements are all recorded, or nothing is.
-- ---------------------------------------------------------------------------

create or replace function public.record_sale(p_sale jsonb)
returns public.sales
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_id uuid := (p_sale ->> 'id')::uuid;
  v_sold_at timestamptz := coalesce((p_sale ->> 'sold_at')::timestamptz, now());
  v_date date := public.tunis_date(v_sold_at);
  v_existing public.sales;
  v_sale public.sales;
  v_item jsonb;
  v_quantity integer;
  v_price bigint;
  v_name text;
  v_total bigint := 0;
  v_count integer := 0;
  v_number integer;
  v_missing text;
  v_line record;
begin
  if v_owner is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;
  if v_id is null then
    raise exception 'Identifiant de vente manquant' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 0));

  select * into v_existing from public.sales where id = v_id;
  if found then
    if v_existing.owner_id <> v_owner then
      raise exception 'Identifiant de vente déjà utilisé' using errcode = '23505';
    end if;
    return v_existing; -- idempotent retry: nothing recorded, nothing deducted
  end if;

  if jsonb_typeof(p_sale -> 'items') is distinct from 'array' or jsonb_array_length(p_sale -> 'items') = 0 then
    raise exception 'Une vente doit contenir au moins un produit' using errcode = '22023';
  end if;
  if jsonb_array_length(p_sale -> 'items') > 50 then
    raise exception 'Une vente ne peut pas dépasser 50 produits différents' using errcode = '22023';
  end if;
  if v_sold_at > now() + interval '10 minutes' then
    raise exception 'Date de vente dans le futur : vérifiez l''heure de l''appareil' using errcode = '22023';
  end if;
  if (select count(distinct i ->> 'product_id') from jsonb_array_elements(p_sale -> 'items') as i)
     <> jsonb_array_length(p_sale -> 'items') then
    raise exception 'Un produit apparaît plusieurs fois dans la vente' using errcode = '22023';
  end if;

  if exists (select 1 from public.daily_closures where owner_id = v_owner and business_date = v_date) then
    raise exception 'La journée du % est déjà clôturée', v_date using errcode = 'P0001';
  end if;

  for v_item in select * from jsonb_array_elements(p_sale -> 'items') loop
    v_quantity := (v_item ->> 'quantity')::integer;
    v_price := (v_item ->> 'unit_price_millimes')::bigint;
    v_name := btrim(v_item ->> 'product_name');
    if v_quantity is null or v_quantity <= 0 or v_quantity > 999 then
      raise exception 'Quantité invalide (1 à 999)' using errcode = '22023';
    end if;
    if v_price is null or v_price <= 0 or v_price > 10000000 then
      raise exception 'Prix invalide' using errcode = '22023';
    end if;
    if v_name is null or char_length(v_name) not between 1 and 80 then
      raise exception 'Nom de produit invalide' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.products
      where id = (v_item ->> 'product_id')::uuid and owner_id = v_owner
    ) then
      raise exception 'Produit inconnu' using errcode = '23503';
    end if;
    v_total := v_total + v_quantity::bigint * v_price;
    v_count := v_count + v_quantity;
  end loop;

  -- Every tracked product must have enough stock, otherwise the whole sale is refused.
  select string_agg(format('« %s » (disponible : %s, nécessaire : %s)', pr.name,
           public.stock_label(st.quantity_milli, st.unit),
           public.stock_label((i ->> 'quantity')::bigint * st.per_sale_milli, st.unit)), ', ' order by pr.name)
  into v_missing
  from jsonb_array_elements(p_sale -> 'items') as i
  join public.product_stock st on st.product_id = (i ->> 'product_id')::uuid and st.owner_id = v_owner and st.tracking
  join public.products pr on pr.id = st.product_id
  where st.quantity_milli < (i ->> 'quantity')::bigint * st.per_sale_milli;
  if v_missing is not null then
    raise exception 'Stock insuffisant : %', v_missing using errcode = 'P0001', hint = 'stock_insufficient';
  end if;

  -- Per-owner sequential sale number, serialised by the lock above.
  select coalesce(max(sale_number), 0) + 1 into v_number from public.sales where owner_id = v_owner;

  insert into public.sales (id, owner_id, sale_number, device_id, sold_at, business_date, total_millimes, item_count)
  values (v_id, v_owner, v_number, p_sale ->> 'device_id', v_sold_at, v_date, v_total, v_count)
  returning * into v_sale;

  insert into public.sale_items (id, owner_id, sale_id, product_id, product_name_snapshot,
                                 unit_price_millimes, quantity, subtotal_millimes)
  select coalesce((i ->> 'id')::uuid, gen_random_uuid()), v_owner, v_id, (i ->> 'product_id')::uuid,
         btrim(i ->> 'product_name'), (i ->> 'unit_price_millimes')::bigint, (i ->> 'quantity')::integer,
         (i ->> 'quantity')::bigint * (i ->> 'unit_price_millimes')::bigint
  from jsonb_array_elements(p_sale -> 'items') as i;

  for v_line in
    select si.product_id, si.quantity::bigint * st.per_sale_milli as used
    from public.sale_items si
    join public.product_stock st on st.product_id = si.product_id and st.tracking
    where si.sale_id = v_id
    order by si.product_name_snapshot, si.product_id
  loop
    perform public.apply_stock_movement(gen_random_uuid(), v_owner, v_line.product_id, 'sale', -v_line.used,
      null, v_id, p_sale ->> 'device_id', v_sold_at);
  end loop;

  return v_sale;
end;
$$;

-- ---------------------------------------------------------------------------
-- cancel_sale: same rules as before (Phase 8). Added: what the sale deducted
-- (its own movements, not today's settings) goes back into the stock, in the
-- same transaction. A sale made before tracking has no movement: nothing is
-- given back. If the unit changed since the sale, even if it was changed back,
-- the stock was counted again in between: the old quantity has no meaning any
-- more. A zero movement keeps the trace and asks for a check.
-- ---------------------------------------------------------------------------

create or replace function public.cancel_sale(p_sale_id uuid, p_reason text default null, p_cancelled_at timestamptz default null)
returns public.sales
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_sale public.sales;
  v_line record;
begin
  if v_owner is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 0));

  select * into v_sale from public.sales where id = p_sale_id and owner_id = v_owner for update;
  if not found then
    raise exception 'Vente introuvable' using errcode = 'P0002';
  end if;
  if v_sale.status = 'cancelled' then
    return v_sale; -- idempotent retry: nothing given back twice
  end if;
  if exists (select 1 from public.daily_closures where owner_id = v_owner and business_date = v_sale.business_date) then
    raise exception 'La journée du % est déjà clôturée', v_sale.business_date using errcode = 'P0001';
  end if;

  update public.sales
  set status = 'cancelled', cancelled_at = coalesce(p_cancelled_at, now()), cancel_reason = p_reason
  where id = p_sale_id
  returning * into v_sale;

  for v_line in
    select m.product_id, -m.quantity_milli as used,
           -- Each unit change starts a new count with an "initial" movement.
           m.unit = st.unit and not exists (
             select 1 from public.stock_movements later
             where later.owner_id = v_owner and later.product_id = m.product_id
               and later.type = 'initial' and later.seq > m.seq
           ) as same_unit
    from public.stock_movements m
    join public.product_stock st on st.product_id = m.product_id
    where m.sale_id = p_sale_id and m.owner_id = v_owner and m.type = 'sale'
    order by m.seq
  loop
    perform public.apply_stock_movement(gen_random_uuid(), v_owner, v_line.product_id, 'sale_cancel',
      case when v_line.same_unit then v_line.used else 0 end,
      case when v_line.same_unit then p_reason else 'Unité changée depuis la vente : stock à vérifier' end,
      p_sale_id, null, v_sale.cancelled_at);
  end loop;

  return v_sale;
end;
$$;

-- ---------------------------------------------------------------------------
-- stock_consumption: stock used by validated sales of a period, per product
-- and unit (business dates, cancelled sales excluded). RLS applies.
-- ---------------------------------------------------------------------------

create or replace function public.stock_consumption(p_from date, p_to date)
returns table (product_id uuid, product_name text, unit text, consumed_milli bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select m.product_id, p.name, m.unit, sum(-m.quantity_milli)::bigint
  from public.stock_movements m
  join public.sales s on s.id = m.sale_id
  join public.products p on p.id = m.product_id
  where m.owner_id = (select auth.uid())
    and m.type = 'sale'
    and s.status = 'validated'
    and s.business_date between p_from and p_to
  group by m.product_id, p.name, m.unit
  order by p.name, m.unit
$$;

revoke all on function public.stock_movements_guard() from public, anon, authenticated;
revoke all on function public.stock_label(bigint, text) from public, anon, authenticated;
revoke all on function public.apply_stock_movement(uuid, uuid, uuid, text, bigint, text, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.configure_stock(jsonb) from public, anon;
revoke all on function public.record_stock_movement(jsonb) from public, anon;
revoke all on function public.record_sale(jsonb) from public, anon;
revoke all on function public.cancel_sale(uuid, text, timestamptz) from public, anon;
revoke all on function public.stock_consumption(date, date) from public, anon;
grant execute on function public.configure_stock(jsonb) to authenticated;
grant execute on function public.record_stock_movement(jsonb) to authenticated;
grant execute on function public.record_sale(jsonb) to authenticated;
grant execute on function public.cancel_sale(uuid, text, timestamptz) to authenticated;
grant execute on function public.stock_consumption(date, date) to authenticated;

commit;
