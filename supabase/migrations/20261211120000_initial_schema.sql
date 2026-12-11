-- CaféManager — initial schema (Phase 3)
-- Money is always bigint millimes (1 DT = 1000). Business dates are Africa/Tunis.
-- Every row belongs to one owner (auth.users) and is protected by RLS.
-- Sales are written only through the record_sale / cancel_sale functions so
-- totals, snapshots and idempotency are enforced server-side.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.tunis_date(ts timestamptz)
returns date
language sql
immutable
set search_path = ''
as $$ select (ts at time zone 'Africa/Tunis')::date $$;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) between 1 and 80),
  cafe_name text check (cafe_name is null or char_length(cafe_name) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 50),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);
create unique index categories_owner_name_key on public.categories (owner_id, lower(btrim(name)));

create table public.products (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  price_millimes bigint not null check (price_millimes > 0),
  image_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (category_id, owner_id) references public.categories (id, owner_id) on delete restrict
);
create index products_owner_category_idx on public.products (owner_id, category_id);
create unique index products_owner_name_key on public.products (owner_id, lower(btrim(name)));

create table public.sales (
  -- Generated on the device: the primary key is the idempotency key for sync.
  id uuid primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  sale_number integer not null check (sale_number > 0),
  device_id text,
  sold_at timestamptz not null,
  business_date date not null,
  total_millimes bigint not null check (total_millimes > 0),
  item_count integer not null check (item_count > 0),
  status text not null default 'validated' check (status in ('validated', 'cancelled')),
  cancelled_at timestamptz,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  unique (owner_id, sale_number),
  check (business_date = public.tunis_date(sold_at)),
  check ((status = 'cancelled') = (cancelled_at is not null))
);
create index sales_owner_date_idx on public.sales (owner_id, business_date);
create index sales_owner_sold_at_idx on public.sales (owner_id, sold_at desc);

create table public.sale_items (
  id uuid primary key,
  owner_id uuid not null,
  sale_id uuid not null,
  product_id uuid not null,
  product_name_snapshot text not null check (char_length(product_name_snapshot) between 1 and 80),
  unit_price_millimes bigint not null check (unit_price_millimes > 0),
  quantity integer not null check (quantity > 0),
  subtotal_millimes bigint not null,
  created_at timestamptz not null default now(),
  check (subtotal_millimes = quantity::bigint * unit_price_millimes),
  foreign key (sale_id, owner_id) references public.sales (id, owner_id) on delete cascade,
  foreign key (product_id, owner_id) references public.products (id, owner_id) on delete restrict
);
create index sale_items_sale_idx on public.sale_items (sale_id);
create index sale_items_owner_product_idx on public.sale_items (owner_id, product_id);

create table public.daily_closures (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  business_date date not null,
  total_revenue_millimes bigint not null check (total_revenue_millimes >= 0),
  total_products_sold integer not null check (total_products_sold >= 0),
  total_transactions integer not null check (total_transactions >= 0),
  cancelled_transactions integer not null default 0 check (cancelled_transactions >= 0),
  report jsonb not null default '[]'::jsonb,
  closed_at timestamptz not null default now(),
  unique (owner_id, business_date)
);

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger categories_updated_at before update on public.categories
  for each row execute function public.set_updated_at();
create trigger products_updated_at before update on public.products
  for each row execute function public.set_updated_at();
create trigger sales_updated_at before update on public.sales
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security: each owner sees only their own rows.
-- Sales, sale items and closures are read-only for clients; they are written
-- by the security-definer functions below.
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;
alter table public.daily_closures enable row level security;

create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy categories_all on public.categories for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy products_all on public.products for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy sales_select on public.sales for select to authenticated
  using (owner_id = (select auth.uid()));
create policy sale_items_select on public.sale_items for select to authenticated
  using (owner_id = (select auth.uid()));
create policy daily_closures_select on public.daily_closures for select to authenticated
  using (owner_id = (select auth.uid()));

revoke all on public.profiles, public.categories, public.products, public.sales,
  public.sale_items, public.daily_closures from anon;
revoke insert, update, delete on public.sales, public.sale_items, public.daily_closures from authenticated;
revoke insert, delete on public.profiles from authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.categories, public.products to authenticated;
grant select on public.sales, public.sale_items, public.daily_closures to authenticated;

-- ---------------------------------------------------------------------------
-- New owner: profile + default categories from the specification.
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  insert into public.categories (owner_id, name, sort_order)
  select new.id, c.name, c.ord
  from (values ('Café', 1), ('Boisson gazeuse', 2), ('Eau', 3), ('Thé', 4), ('Jus', 5), ('Autre', 6))
    as c(name, ord)
  on conflict do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- record_sale: idempotent creation of a sale with its items.
-- p_sale = {
--   "id": uuid, "sold_at": timestamptz, "device_id": text?,
--   "items": [{ "id": uuid, "product_id": uuid, "product_name": text,
--               "unit_price_millimes": int, "quantity": int }]
-- }
-- Name and price snapshots come from the device (the price at the moment of
-- sale, possibly offline). Totals are recomputed here. Calling it again with
-- the same id returns the existing sale and creates nothing.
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
  v_total bigint := 0;
  v_count integer := 0;
  v_number integer;
begin
  if v_owner is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;
  if v_id is null then
    raise exception 'Identifiant de vente manquant' using errcode = '22023';
  end if;

  select * into v_existing from public.sales where id = v_id;
  if found then
    if v_existing.owner_id <> v_owner then
      raise exception 'Identifiant de vente déjà utilisé' using errcode = '23505';
    end if;
    return v_existing; -- idempotent retry
  end if;

  if jsonb_typeof(p_sale -> 'items') <> 'array' or jsonb_array_length(p_sale -> 'items') = 0 then
    raise exception 'Une vente doit contenir au moins un produit' using errcode = '22023';
  end if;

  if exists (select 1 from public.daily_closures where owner_id = v_owner and business_date = v_date) then
    raise exception 'La journée du % est déjà clôturée', v_date using errcode = 'P0001';
  end if;

  for v_item in select * from jsonb_array_elements(p_sale -> 'items') loop
    if (v_item ->> 'quantity')::integer is null or (v_item ->> 'quantity')::integer <= 0 then
      raise exception 'Quantité invalide' using errcode = '22023';
    end if;
    if (v_item ->> 'unit_price_millimes')::bigint is null or (v_item ->> 'unit_price_millimes')::bigint <= 0 then
      raise exception 'Prix invalide' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.products
      where id = (v_item ->> 'product_id')::uuid and owner_id = v_owner
    ) then
      raise exception 'Produit inconnu' using errcode = '23503';
    end if;
    v_total := v_total + (v_item ->> 'quantity')::bigint * (v_item ->> 'unit_price_millimes')::bigint;
    v_count := v_count + (v_item ->> 'quantity')::integer;
  end loop;

  -- Per-owner sequential sale number, serialised per owner.
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 0));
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

  return v_sale;
end;
$$;

-- ---------------------------------------------------------------------------
-- cancel_sale: idempotent cancellation. The sale stays in history with its
-- status and is excluded from every calculation.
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
begin
  if v_owner is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;

  select * into v_sale from public.sales where id = p_sale_id and owner_id = v_owner for update;
  if not found then
    raise exception 'Vente introuvable' using errcode = 'P0002';
  end if;
  if v_sale.status = 'cancelled' then
    return v_sale; -- idempotent retry
  end if;
  if exists (select 1 from public.daily_closures where owner_id = v_owner and business_date = v_sale.business_date) then
    raise exception 'La journée du % est déjà clôturée', v_sale.business_date using errcode = 'P0001';
  end if;

  update public.sales
  set status = 'cancelled', cancelled_at = coalesce(p_cancelled_at, now()), cancel_reason = p_reason
  where id = p_sale_id
  returning * into v_sale;
  return v_sale;
end;
$$;

-- ---------------------------------------------------------------------------
-- product_stats: per-product quantity, revenue and share for a period.
-- Validated sales only. Every active product appears, with zeros when it did
-- not sell; inactive products appear only if they sold in the period.
-- share_bp is in basis points (5294 = 52.94 %), rounded half up.
-- Revenue is grouped by product id; the displayed name is the current one.
-- ---------------------------------------------------------------------------

create or replace function public.product_stats(p_from date, p_to date)
returns table (
  product_id uuid,
  product_name text,
  category_name text,
  is_active boolean,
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
    select si.product_id, sum(si.quantity)::bigint as qty, sum(si.subtotal_millimes)::bigint as revenue
    from public.sale_items si
    join public.sales s on s.id = si.sale_id
    where s.owner_id = (select auth.uid())
      and s.status = 'validated'
      and s.business_date between p_from and p_to
    group by si.product_id
  ),
  total as (select coalesce(sum(revenue), 0)::bigint as revenue from sold)
  select p.id, p.name, c.name, p.is_active,
         coalesce(sold.qty, 0), coalesce(sold.revenue, 0),
         case when total.revenue = 0 or sold.revenue is null then 0
              else ((sold.revenue * 20000 + total.revenue) / (total.revenue * 2))::integer end
  from public.products p
  join public.categories c on c.id = p.category_id
  left join sold on sold.product_id = p.id
  cross join total
  where p.owner_id = (select auth.uid())
    and (p.is_active or sold.product_id is not null)
  order by coalesce(sold.qty, 0) desc, coalesce(sold.revenue, 0) desc, p.name
$$;

-- ---------------------------------------------------------------------------
-- daily_summary: one row per business date in the period (including days with
-- no sales, at zero). Validated sales only.
-- ---------------------------------------------------------------------------

create or replace function public.daily_summary(p_from date, p_to date)
returns table (
  business_date date,
  revenue_millimes bigint,
  transactions integer,
  products_sold bigint,
  cancelled_transactions integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  select d::date,
         coalesce(sum(s.total_millimes) filter (where s.status = 'validated'), 0)::bigint,
         (count(s.id) filter (where s.status = 'validated'))::integer,
         coalesce(sum(s.item_count) filter (where s.status = 'validated'), 0)::bigint,
         (count(s.id) filter (where s.status = 'cancelled'))::integer
  from generate_series(p_from, p_to, interval '1 day') as d
  left join public.sales s
    on s.business_date = d::date and s.owner_id = (select auth.uid())
  group by d
  order by d
$$;

-- ---------------------------------------------------------------------------
-- close_day: one closing per business date. Totals are computed here from
-- validated sales; a second call for the same date is refused.
-- ---------------------------------------------------------------------------

create or replace function public.close_day(p_business_date date)
returns public.daily_closures
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_closure public.daily_closures;
  v_summary record;
  v_report jsonb;
begin
  if v_owner is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;
  if p_business_date > public.tunis_date(now()) then
    raise exception 'Impossible de clôturer une date future' using errcode = '22023';
  end if;
  if exists (select 1 from public.daily_closures where owner_id = v_owner and business_date = p_business_date) then
    raise exception 'La journée du % est déjà clôturée', p_business_date using errcode = '23505';
  end if;

  select * into v_summary from public.daily_summary(p_business_date, p_business_date);

  select coalesce(jsonb_agg(to_jsonb(ps)), '[]'::jsonb) into v_report
  from public.product_stats(p_business_date, p_business_date) ps;

  insert into public.daily_closures (owner_id, business_date, total_revenue_millimes, total_products_sold,
                                     total_transactions, cancelled_transactions, report)
  values (v_owner, p_business_date, v_summary.revenue_millimes, v_summary.products_sold,
          v_summary.transactions, v_summary.cancelled_transactions, v_report)
  returning * into v_closure;
  return v_closure;
end;
$$;

revoke all on function public.record_sale(jsonb) from public, anon;
revoke all on function public.cancel_sale(uuid, text, timestamptz) from public, anon;
revoke all on function public.close_day(date) from public, anon;
revoke all on function public.product_stats(date, date) from public, anon;
revoke all on function public.daily_summary(date, date) from public, anon;
revoke all on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.record_sale(jsonb) to authenticated;
grant execute on function public.cancel_sale(uuid, text, timestamptz) to authenticated;
grant execute on function public.close_day(date) to authenticated;
grant execute on function public.product_stats(date, date) to authenticated;
grant execute on function public.daily_summary(date, date) to authenticated;
