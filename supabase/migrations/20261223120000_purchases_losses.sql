-- CaféManager — Phase 15.3 / 15.4: purchases, losses, purchase cancellation
--
-- Run after 20261222120000_stock_lots_fifo.sql.
--
-- * A purchase is a stock entry (stock_movements.type = 'entry') and its lot:
--   no second table that could disagree with the stock. An entry whose price was
--   not given is a purchase of unknown cost.
-- * New movement types: 'loss' (breakage, expiry, theft…), kept apart from the
--   other exits, and 'purchase_cancel'.
-- * Cancelling a purchase takes back what remains of it. What was already sold
--   or lost keeps its lot and its cost; nothing is deleted.
-- * Existing rows are not changed. Everything below is applied, or nothing is.

begin;

-- ---------------------------------------------------------------------------
-- Journal: two more types, the supplier, and the purchase that is cancelled
-- ---------------------------------------------------------------------------

alter table public.stock_movements
  add column supplier text,
  add column purchase_id uuid;

alter table public.stock_movements drop constraint stock_movements_type_check;
alter table public.stock_movements
  add constraint stock_movements_type_check
    check (type in ('initial', 'entry', 'exit', 'loss', 'correction', 'sale', 'sale_cancel', 'purchase_cancel')),
  -- The signs of the first types are still checked by the Phase 14 constraint.
  add constraint stock_movements_new_types_sign check (type not in ('loss', 'purchase_cancel') or quantity_milli < 0),
  add constraint stock_movements_supplier_check
    check (supplier is null or (type = 'entry' and char_length(supplier) between 1 and 80)),
  add constraint stock_movements_purchase_check check ((type = 'purchase_cancel') = (purchase_id is not null)),
  add constraint stock_movements_purchase_fk
    foreign key (purchase_id, owner_id) references public.stock_movements (id, owner_id);

create index stock_movements_purchase_idx on public.stock_movements (purchase_id) where purchase_id is not null;
create index stock_movements_date_idx on public.stock_movements (owner_id, occurred_at);

-- ---------------------------------------------------------------------------
-- apply_stock_movement: same rules as Phase 15.1. Added: the supplier, and the
-- purchase whose lots a cancellation takes from.
-- Dropped first: adding parameters would create a second function beside it.
-- ---------------------------------------------------------------------------

drop function public.apply_stock_movement(uuid, uuid, uuid, text, bigint, text, uuid, text, timestamptz, bigint, bigint, date, text, text);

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
  p_cost_source text default 'entered',
  p_supplier text default null,
  p_purchase uuid default null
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
  v_purchase_seq bigint;
begin
  select * into strict v_stock from public.product_stock
  where product_id = p_product and owner_id = p_owner for update;
  select name into strict v_name from public.products where id = p_product and owner_id = p_owner;
  select coalesce(max(seq), 0) + 1 into v_seq from public.stock_movements where owner_id = p_owner;

  insert into public.stock_movements (id, owner_id, seq, product_id, product_name_snapshot, type, unit,
    quantity_milli, before_milli, after_milli, reason, sale_id, created_by, device_id, occurred_at,
    supplier, purchase_id)
  values (p_id, p_owner, v_seq, p_product, btrim(v_name), p_type, v_stock.unit,
    p_quantity, v_stock.quantity_milli, v_stock.quantity_milli + p_quantity,
    nullif(btrim(p_reason), ''), p_sale, p_owner, p_device, p_occurred_at,
    p_supplier, p_purchase)
  returning * into v_movement;

  update public.product_stock set quantity_milli = v_movement.after_milli where product_id = p_product;

  if p_quantity < 0 then
    -- First in, first out. A cancelled purchase takes only from its own lots: the
    -- original one and those that replaced it keep the same fifo_seq.
    if p_purchase is not null then
      select seq into strict v_purchase_seq from public.stock_movements where id = p_purchase and owner_id = p_owner;
    end if;
    v_left := -p_quantity;
    for v_lot in
      select id, remaining_milli, remaining_cost_millimes from public.stock_lots
      where owner_id = p_owner and product_id = p_product and remaining_milli > 0
        and (v_purchase_seq is null or (source = 'purchase' and fifo_seq = v_purchase_seq))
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
-- record_stock_movement: same rules as Phase 15.1. Added: type 'loss' (an exit
-- whose reason is required) and, for an entry, an optional "supplier".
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
  v_supplier text := nullif(btrim(p ->> 'supplier'), '');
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

  if v_type is null or v_type not in ('entry', 'exit', 'loss', 'correction') then
    raise exception 'Type de mouvement invalide' using errcode = '22023';
  end if;
  if v_quantity is null or v_quantity > 1000000000000 or v_quantity < 0
     or (v_type <> 'correction' and v_quantity = 0) then
    raise exception 'Quantité invalide' using errcode = '22023';
  end if;
  if char_length(v_reason) > 200 then
    raise exception 'Le motif ne doit pas dépasser 200 caractères' using errcode = '22023';
  end if;
  if v_type = 'loss' and v_reason is null then
    raise exception 'Indiquez le motif de la perte' using errcode = '22023';
  end if;
  if v_at > now() + interval '10 minutes' then
    raise exception 'Date du mouvement dans le futur : vérifiez l''heure de l''appareil' using errcode = '22023';
  end if;

  if v_type <> 'entry' and (p ->> 'unit_cost_millimes' is not null or p ->> 'total_cost_millimes' is not null
                            or v_purchase_date is not null or v_reference is not null
                            or v_supplier is not null) then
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
  if char_length(v_supplier) > 80 then
    raise exception 'Le nom du fournisseur ne doit pas dépasser 80 caractères' using errcode = '22023';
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
  elsif v_type in ('exit', 'loss') then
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
    v_cost.unit_cost, v_cost.total_cost, v_purchase_date, v_reference, 'entered', v_supplier);
end;
$$;

-- ---------------------------------------------------------------------------
-- cancel_purchase: takes back what remains of a purchase. Idempotent on the id.
-- p = { "id": uuid, "purchase_id": uuid (the entry), "reason": text | null,
--       "remaining_milli": int (what the owner saw) }
-- Can be used again if a sale cancelled later gives stock back to the purchase.
-- ---------------------------------------------------------------------------

create function public.cancel_purchase(p jsonb)
returns public.stock_movements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_id uuid := (p ->> 'id')::uuid;
  v_purchase_id uuid := (p ->> 'purchase_id')::uuid;
  v_seen bigint := (p ->> 'remaining_milli')::bigint;
  v_reason text := nullif(btrim(p ->> 'reason'), '');
  v_existing public.stock_movements;
  v_purchase public.stock_movements;
  v_stock public.product_stock;
  v_remaining bigint;
begin
  if v_owner is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;
  if v_id is null or v_purchase_id is null or v_seen is null then
    raise exception 'Annulation d''achat incomplète' using errcode = '22023';
  end if;
  if char_length(v_reason) > 200 then
    raise exception 'Le motif ne doit pas dépasser 200 caractères' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 0));

  select * into v_existing from public.stock_movements where id = v_id;
  if found then
    if v_existing.owner_id = v_owner and v_existing.purchase_id = v_purchase_id then
      return v_existing; -- idempotent retry
    end if;
    raise exception 'Identifiant de mouvement déjà utilisé' using errcode = '23505';
  end if;

  select * into v_purchase from public.stock_movements
  where id = v_purchase_id and owner_id = v_owner and type = 'entry';
  if not found then
    raise exception 'Achat introuvable' using errcode = '22023';
  end if;
  select * into strict v_stock from public.product_stock where product_id = v_purchase.product_id for update;
  if not v_stock.tracking then
    raise exception 'Le stock de « % » n''est pas suivi', v_purchase.product_name_snapshot using errcode = 'P0001', hint = 'stock_untracked';
  end if;

  select coalesce(sum(remaining_milli), 0) into v_remaining from public.stock_lots
  where owner_id = v_owner and product_id = v_purchase.product_id and source = 'purchase' and fifo_seq = v_purchase.seq;
  if v_remaining = 0 then
    raise exception 'Il ne reste rien de cet achat en stock : il ne peut plus être annulé' using errcode = 'P0001', hint = 'stock_conflict';
  end if;
  if v_remaining <> v_seen then
    raise exception 'La quantité restante de cet achat a changé (sur le serveur : %)', public.stock_label(v_remaining, v_stock.unit)
      using errcode = 'P0001', hint = 'stock_conflict';
  end if;

  return public.apply_stock_movement(v_id, v_owner, v_purchase.product_id, 'purchase_cancel', -v_remaining, v_reason,
    null, p ->> 'device_id', now(), p_purchase => v_purchase_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- replace_purchase: corrects a purchase nobody has used yet (quantity, price,
-- date, supplier…): cancelled and entered again, together or not at all.
-- p = { "cancel": argument of cancel_purchase,
--       "entry": argument of record_stock_movement (type "entry", same product) }
-- ---------------------------------------------------------------------------

create function public.replace_purchase(p jsonb)
returns public.stock_movements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_purchase public.stock_movements;
  v_cancelled public.stock_movements;
begin
  if v_owner is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 0));
  select * into v_purchase from public.stock_movements
  where id = (p #>> '{cancel,purchase_id}')::uuid and owner_id = v_owner and type = 'entry';
  if not found then
    raise exception 'Achat introuvable' using errcode = '22023';
  end if;
  if (p #>> '{entry,type}') is distinct from 'entry'
     or (p #>> '{entry,product_id}')::uuid is distinct from v_purchase.product_id then
    raise exception 'Correction d''achat invalide' using errcode = '22023';
  end if;
  v_cancelled := public.cancel_purchase(p -> 'cancel');
  if v_cancelled.quantity_milli <> -v_purchase.quantity_milli then
    raise exception 'Une partie de cet achat est déjà utilisée : corrigez le prix de ce qui reste, ou annulez le reste'
      using errcode = 'P0001', hint = 'stock_conflict';
  end if;
  return public.record_stock_movement(p -> 'entry');
end;
$$;

revoke all on function public.apply_stock_movement(uuid, uuid, uuid, text, bigint, text, uuid, text, timestamptz, bigint, bigint, date, text, text, text, uuid)
  from public, anon, authenticated;
revoke all on function public.record_stock_movement(jsonb) from public, anon;
revoke all on function public.cancel_purchase(jsonb) from public, anon;
revoke all on function public.replace_purchase(jsonb) from public, anon;
grant execute on function public.record_stock_movement(jsonb) to authenticated;
grant execute on function public.cancel_purchase(jsonb) to authenticated;
grant execute on function public.replace_purchase(jsonb) to authenticated;

commit;
