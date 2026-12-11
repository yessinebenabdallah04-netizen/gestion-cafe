-- CaféManager — products and categories rules (Phase 5)
-- Run after 20261211130000_auth_hardening.sql.
--
-- Upper bound on product prices (10 000 DT = 10 000 000 millimes), the same
-- limit as the app's form validation. It catches typing mistakes such as an
-- amount entered in millimes instead of dinars.
--
-- Already enforced by the initial schema and relied on by Phase 5:
--   * products/categories are read and written only by their owner (RLS);
--   * a product appearing in a sale cannot be deleted (sale_items foreign key,
--     on delete restrict): the app offers deactivation instead;
--   * a category that still has products cannot be deleted (products foreign
--     key, on delete restrict);
--   * a product can only use a category of the same owner (composite foreign key).

alter table public.products
  add constraint products_price_max check (price_millimes <= 10000000);
