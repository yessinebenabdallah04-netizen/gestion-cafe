-- CaféManager — authentication hardening (Phase 4)
-- Run after 20261211120000_initial_schema.sql.
--
-- 1. Supabase grants every table privilege (TRUNCATE, REFERENCES, TRIGGER
--    included) to anon and authenticated by default. TRUNCATE ignores Row Level
--    Security, so clients must never hold it. Clients keep only the privileges
--    granted explicitly in the initial schema.
-- 2. The owner may edit only the display fields of their profile, never its id
--    or timestamps.

revoke truncate, references, trigger on
  public.profiles, public.categories, public.products,
  public.sales, public.sale_items, public.daily_closures
from anon, authenticated;

revoke update on public.profiles from authenticated;
grant update (display_name, cafe_name) on public.profiles to authenticated;
