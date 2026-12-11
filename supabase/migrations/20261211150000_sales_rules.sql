-- CaféManager — sales rules (Phase 6)
-- Run after 20261211140000_catalog_rules.sql.
--
-- Same limits as the app (src/lib/sales/cart.ts), enforced again here:
--   * at most 999 units per line, at most 50 lines per sale;
--   * unit price at most 10 000 DT (10 000 000 millimes), like products;
--   * each product at most once per sale (the app merges quantities);
--   * product name snapshot required (1 to 80 characters after trimming);
--   * a sale cannot be dated more than 10 minutes in the future (device clock).
-- Everything else in record_sale is unchanged: idempotent on the sale id,
-- totals recomputed on the server, closed days refused, owner's products only.

alter table public.sale_items
  add constraint sale_items_quantity_max check (quantity <= 999),
  add constraint sale_items_unit_price_max check (unit_price_millimes <= 10000000);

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

-- create or replace keeps the existing grants (authenticated only, see the
-- initial schema); restated here so this file is self-explanatory.
revoke all on function public.record_sale(jsonb) from public, anon;
grant execute on function public.record_sale(jsonb) to authenticated;
