-- Daily closing (owner's Phase 8): verified snapshot, integrity check, no
-- duplicate and no change after closing.
--
-- * close_day(date, expected_sales, expected_revenue, expected_cancelled)
--   computes every figure on the server from validated sales (stats_report:
--   Africa/Tunis business date, integer millimes, cancelled sales only as a
--   count) and stores a complete snapshot: totals, average sale, products,
--   categories, hours and the café name at closing time. When the app sends
--   the figures the owner reviewed, the closing is refused if the sales
--   changed meanwhile, so the owner always confirms exactly what is stored.
-- * One closing per owner and business date: unique constraint + check under
--   the same per-owner lock as record_sale and cancel_sale, so a sale can
--   neither be recorded nor cancelled while its day is being closed.
-- * A trigger on sales refuses any insert or update on a closed day (also
--   protects against direct SQL, not only the app functions).
-- * Closings are final: a trigger refuses every update, and every delete
--   except when the owner's account itself is deleted (cascade) or when an
--   administrator explicitly sets cafemanager.allow_closure_delete = 'on'.
-- * integrity_sha256 is a fingerprint of all stored figures; closure_intact()
--   recomputes it, so any change made outside the app (even with the trigger
--   disabled) is detected and shown.

alter table public.daily_closures
  add column average_sale_millimes bigint not null default 0 check (average_sale_millimes >= 0),
  add column snapshot jsonb not null default '{}'::jsonb,
  add column integrity_sha256 text;

-- ---------------------------------------------------------------------------
-- Fingerprint of a closing (deterministic: jsonb text is canonical, the
-- closing time is written in UTC with microseconds).
-- ---------------------------------------------------------------------------

create or replace function public.closure_fingerprint(
  p_business_date date,
  p_revenue bigint,
  p_products_sold integer,
  p_transactions integer,
  p_cancelled integer,
  p_average bigint,
  p_report jsonb,
  p_snapshot jsonb,
  p_closed_at timestamptz
)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(jsonb_build_object(
    'business_date', p_business_date,
    'revenue', p_revenue,
    'products_sold', p_products_sold,
    'transactions', p_transactions,
    'cancelled', p_cancelled,
    'average', p_average,
    'report', p_report,
    'snapshot', p_snapshot,
    'closed_at', to_char(p_closed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')
  )::text, 'UTF8')), 'hex')
$$;

-- Computed field: select=*,closure_intact in the API.
create or replace function public.closure_intact(c public.daily_closures)
returns boolean
language sql
stable
set search_path = ''
as $$
  select c.integrity_sha256 is not null
     and c.integrity_sha256 = public.closure_fingerprint(
           c.business_date, c.total_revenue_millimes, c.total_products_sold, c.total_transactions,
           c.cancelled_transactions, c.average_sale_millimes, c.report, c.snapshot, c.closed_at)
$$;

-- ---------------------------------------------------------------------------
-- Closings are final.
-- ---------------------------------------------------------------------------

create or replace function public.daily_closures_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'Une clôture est définitive : elle ne peut pas être modifiée' using errcode = '55000';
  end if;
  if exists (select 1 from auth.users where id = old.owner_id)
     and coalesce(current_setting('cafemanager.allow_closure_delete', true), '') <> 'on' then
    raise exception 'Une clôture est définitive : elle ne peut pas être supprimée' using errcode = '55000';
  end if;
  return old;
end;
$$;

create trigger daily_closures_guard
  before update or delete on public.daily_closures
  for each row execute function public.daily_closures_guard();

-- ---------------------------------------------------------------------------
-- No sale can be added to, or changed on, a closed day.
-- ---------------------------------------------------------------------------

create or replace function public.sales_closed_day_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.daily_closures
             where owner_id = new.owner_id and business_date = new.business_date)
     or (tg_op = 'UPDATE' and exists (select 1 from public.daily_closures
             where owner_id = old.owner_id and business_date = old.business_date)) then
    raise exception 'La journée du % est déjà clôturée', new.business_date using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger sales_closed_day_guard
  before insert or update on public.sales
  for each row execute function public.sales_closed_day_guard();

-- ---------------------------------------------------------------------------
-- cancel_sale: unchanged, plus the per-owner lock shared with record_sale and
-- close_day (a sale cannot be cancelled while its day is being closed).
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
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 0));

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
-- close_day
-- ---------------------------------------------------------------------------

drop function if exists public.close_day(date);

create function public.close_day(
  p_business_date date,
  p_expected_sales integer default null,
  p_expected_revenue bigint default null,
  p_expected_cancelled integer default null
)
returns public.daily_closures
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_now timestamptz := now();
  v_stats jsonb;
  v_revenue bigint;
  v_sales integer;
  v_items integer;
  v_cancelled integer;
  v_average bigint;
  v_report jsonb;
  v_snapshot jsonb;
  v_closure public.daily_closures;
begin
  if v_owner is null then
    raise exception 'Non authentifié' using errcode = '28000';
  end if;
  if p_business_date is null then
    raise exception 'Date de clôture manquante' using errcode = '22023';
  end if;
  if p_business_date > public.tunis_date(v_now) then
    raise exception 'Impossible de clôturer une date future' using errcode = '22023';
  end if;

  -- Same lock as record_sale and cancel_sale.
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 0));

  if exists (select 1 from public.daily_closures where owner_id = v_owner and business_date = p_business_date) then
    raise exception 'La journée du % est déjà clôturée', p_business_date using errcode = '23505';
  end if;

  -- Every figure comes from the database (validated sales only).
  v_stats := public.stats_report(p_business_date, p_business_date);
  v_revenue := (v_stats -> 'totals' ->> 'revenue')::bigint;
  v_sales := (v_stats -> 'totals' ->> 'sales')::integer;
  v_items := (v_stats -> 'totals' ->> 'items')::integer;
  v_cancelled := (v_stats -> 'totals' ->> 'cancelled')::integer;
  v_average := case when v_sales = 0 then 0 else (v_revenue * 2 + v_sales) / (v_sales * 2) end;

  -- The owner confirms what they reviewed: refuse if the day changed since.
  if p_expected_sales is not null or p_expected_revenue is not null or p_expected_cancelled is not null then
    if p_expected_sales is distinct from v_sales
       or p_expected_revenue is distinct from v_revenue
       or p_expected_cancelled is distinct from v_cancelled then
      raise exception 'Les ventes de cette journée ont changé depuis votre vérification. Relisez le résumé mis à jour avant de clôturer'
        using errcode = 'CM001';
    end if;
  end if;

  select coalesce(jsonb_agg(to_jsonb(ps)), '[]'::jsonb) into v_report
  from public.product_stats(p_business_date, p_business_date) ps;

  v_snapshot := jsonb_build_object(
    'version', 1,
    'business_date', p_business_date,
    'cafe_name', (select cafe_name from public.profiles where id = v_owner),
    'totals', v_stats -> 'totals',
    'average_sale', v_average,
    'products', v_stats -> 'products',
    'categories', v_stats -> 'categories',
    'hours', v_stats -> 'hours'
  );

  begin
    insert into public.daily_closures (owner_id, business_date, total_revenue_millimes, total_products_sold,
                                       total_transactions, cancelled_transactions, average_sale_millimes,
                                       report, snapshot, closed_at, integrity_sha256)
    values (v_owner, p_business_date, v_revenue, v_items, v_sales, v_cancelled, v_average,
            v_report, v_snapshot, v_now,
            public.closure_fingerprint(p_business_date, v_revenue, v_items, v_sales, v_cancelled, v_average,
                                       v_report, v_snapshot, v_now))
    returning * into v_closure;
  exception when unique_violation then
    raise exception 'La journée du % est déjà clôturée', p_business_date using errcode = '23505';
  end;
  return v_closure;
end;
$$;

revoke all on function public.close_day(date, integer, bigint, integer) from public, anon;
revoke all on function public.closure_fingerprint(date, bigint, integer, integer, integer, bigint, jsonb, jsonb, timestamptz) from public, anon;
revoke all on function public.closure_intact(public.daily_closures) from public, anon;
revoke all on function public.daily_closures_guard() from public, anon, authenticated;
revoke all on function public.sales_closed_day_guard() from public, anon, authenticated;
grant execute on function public.close_day(date, integer, bigint, integer) to authenticated;
grant execute on function public.closure_fingerprint(date, bigint, integer, integer, integer, bigint, jsonb, jsonb, timestamptz) to authenticated;
grant execute on function public.closure_intact(public.daily_closures) to authenticated;
