# CaféManager — Architecture

Status: **adopted** (2026-12-11). Phases 1 and 2 follow it. Sections marked *planned* are not implemented yet.

## 1. Overview

```
┌──────────────── Mobile app (Expo, React Native, TypeScript) ────────────────┐
│ src/app/        Expo Router screens (tabs + stack)                          │
│ src/components/ Design system (ui/) and feature components                  │
│ src/features/   Feature logic per domain: products, sales, stats… (planned) │
│ src/domain/     Pure business rules: totals, rankings, closing (planned)    │
│ src/lib/        money (millimes), dates (Africa/Tunis), supabase (planned)  │
│ src/db/         SQLite local store + sync queue (planned, Phase 10)         │
└───────────────┬──────────────────────────────────────────────┬──────────────┘
                │ supabase-js (anon key + user JWT)            │ expo-sqlite
                ▼                                              ▼
       Supabase: Auth + PostgreSQL + RLS               On-device SQLite
```

Principles:

- **Business rules are pure TypeScript functions** in `src/lib` and `src/domain`, unit-tested with Jest, with no UI or network code. Screens call them; they never compute money inline.
- **Money is integer millimes everywhere** (TypeScript `number` checked with `Number.isSafeInteger`, PostgreSQL `bigint`, SQLite `INTEGER`). Parsing a typed amount works on the string, never through floats.
- **Business day = calendar day in `Africa/Tunis`**, computed with `Intl.DateTimeFormat({ timeZone })`, never with the device zone.
- **Local-first sales** (Phase 10): a sale is written to SQLite first, then pushed to Supabase by an idempotent sync queue.

## 2. Folder tree (real, end of Phase 2)

```
gestion-cafe/
├── app.json                 Expo config (name, bundle ids, plugins)
├── package.json             Scripts: start, typecheck, lint, test, check
├── tsconfig.json            Strict TS, "@/..." alias to src/
├── eslint.config.js         eslint-config-expo (flat config)
├── .env.example             Public Supabase variables template
├── assets/images/           App icon, splash, favicon
├── docs/architecture.md     This file
└── src/
    ├── app/
    │   ├── _layout.tsx      Root stack (tabs + Produits + Clôture)
    │   ├── (tabs)/
    │   │   ├── _layout.tsx  Bottom tabs
    │   │   ├── index.tsx    Accueil (dashboard)
    │   │   ├── vente.tsx    Nouvelle vente (caisse)
    │   │   ├── statistiques.tsx
    │   │   ├── historique.tsx
    │   │   └── parametres.tsx
    │   ├── produits.tsx     Produits et catégories
    │   └── cloture.tsx      Clôture journalière
    ├── components/ui/       AppText, Button, Card, Screen, StatCard, Empty/Loading/Error states
    ├── lib/
    │   ├── money.ts         Millimes parse/format, line totals, shares in basis points
    │   └── dates.ts         Africa/Tunis business dates, French formatting
    └── theme/               Palette, spacing, typography
```

## 3. Key technical decisions

| Decision | Choice | Why |
|---|---|---|
| Expo SDK | **58** (latest stable, RN 0.88, React 19.3) | Newest stable SDK at project start, so the app is not born outdated; all native modules taken from the SDK's `bundledNativeModules.json`. |
| Navigation | **Expo Router** (file-based) with JS bottom tabs (`expo-router/js-tabs`) | Official Expo router, typed routes, deep links for free. JS tabs give full control of colours and labels on both platforms. |
| Styling | **`StyleSheet` + typed theme tokens** (`src/theme`) | The latest brief does not list NativeWind; plain StyleSheet avoids a Tailwind/Babel toolchain that often breaks on new SDKs. The palette lives in one file. (The earlier README planned NativeWind; this replaces it.) |
| Icons | `@expo/vector-icons` (Ionicons) | Bundled with Expo Go, no native build needed. |
| Money | Integer millimes, string parsing, percentages as integer basis points (rounded half up) | Spec rule; avoids float drift; percentages stay reproducible from stored integers. |
| Time zone | `Intl` with `Africa/Tunis` | Hermes supports IANA zones on Android and iOS; no extra library. |
| Tests | Jest 30 + `jest-expo` 58 | Official Expo preset. |
| Charts (Phase 7) | `react-native-gifted-charts` + `react-native-svg` (planned) | Works in Expo Go, no Skia native build, bar and pie charts cover the needs. |
| PDF (Phase 9) | `expo-print` + `expo-sharing` | Required by the brief; HTML template rendered to PDF. |
| Offline (Phase 10) | `expo-sqlite` + `@react-native-community/netinfo` + `expo-crypto` UUIDs | Required by the brief; device UUIDs make sync idempotent. |

## 4. Data model (planned, Phase 3)

All tables carry `owner_id uuid references auth.users` and RLS `owner_id = auth.uid()`.

| Table | Key columns | Constraints |
|---|---|---|
| `categories` | id, owner_id, name | unique (owner_id, lower(name)) |
| `products` | id, owner_id, category_id, name, price_millimes bigint, is_active | price ≥ 0 |
| `sales` | **id uuid generated on device**, owner_id, sale_number, business_date, sold_at, total_millimes, status (`validated`/`cancelled`), cancelled_at, device_id | PK = device UUID → upsert is idempotent |
| `sale_items` | id uuid (device), sale_id, product_id, product_name_snapshot, unit_price_millimes, quantity, subtotal_millimes | quantity > 0, subtotal = quantity × unit price (check) |
| `daily_closures` | id, owner_id, business_date, totals, report json, closed_at | **unique (owner_id, business_date)** |

Aggregations (daily revenue, per-product stats including zero-sale products) are done by SQL functions over `validated` sales only, with the same logic mirrored in `src/domain` for offline use.

## 5. Offline and sync (planned, Phase 10)

1. Validating a sale writes `sales` + `sale_items` to SQLite in one transaction, with `sync_status = 'pending'`.
2. A sync worker (on connectivity change, app foreground and after each sale) pushes pending sales through a single RPC that upserts on the device UUID, so a retry after a lost response cannot create a duplicate.
3. Cancellations are pushed the same way (status update keyed by UUID, last write by timestamp).
4. `sale_number` is a per-device local display number; the canonical identity is the UUID.

## 6. Test plan

- Unit tests for every business rule (`src/lib`, `src/domain`), including all MVP acceptance criteria from the spec.
- SQL tests of the schema against a local PostgreSQL 16 (constraints, unique closing, RLS).
- `tsc --noEmit`, `expo lint`, and `expo export` for Android, iOS and web on every phase.
- Visual check of the web build with Playwright; device checks in Expo Go by the owner.

## 7. Risks

- **Clock and time zone on devices**: business dates come from the sale timestamp converted to Africa/Tunis, never from the device's local date string.
- **Sync conflicts**: single owner, so conflicts are limited to cancel-vs-sync; handled by UUID upserts.
- **Expo Go limits**: every chosen module is in Expo Go for SDK 58, so no development build is needed for the MVP.

## 8. Inventory (Phase 14)

- `product_stock` (one row per tracked product) holds the current quantity; `stock_movements` is the append-only journal that explains it. Quantities are integers in thousandths of the unit.
- Writes go only through security-definer functions under the per-owner lock. `record_sale` checks and deducts in the sale's transaction; `cancel_sale` restores from the sale's own movements.
- On the device, sales and movements share one ordered queue with device-generated ids. The stock shown is the last server copy plus the operations it does not include yet.
- Conflicts are refused, never merged silently: a sale without enough stock and a correction based on an outdated count both stay on the device as "Action requise".

Details and rules: README, section C, "Inventory management (Phase 14)".

## 9. Purchase lots and FIFO costs (Phase 15.1)

- `stock_lots` holds each quantity that entered the stock with its own cost; `stock_lot_allocations` says which lots each movement used or gave back; `sale_item_costs` keeps the cost of each sale line.
- `apply_stock_movement` maintains all three with the quantity, in the caller's transaction and under the per-owner lock. `record_sale` and `cancel_sale` are unchanged.
- FIFO order: stock date (purchase date when known, otherwise the day counted or entered), then the order recorded by the server. Costs are never recalculated; an unknown cost is null.
- Opening lots take the purchase price recorded in the settings when it is above zero and the movement history proves that the unit never changed; otherwise their cost is unknown. `supabase/reports/opening_lots_preview.sql` shows the result before the migration.
- `set_lot_cost` completes or corrects a cost by moving what remains to a new lot; past sales and allocations are not touched.
- The device sends operations in order and never computes a cost.

Details and rules: README, section C, "Purchase lots and FIFO costs (Phase 15.1)".

## 10. Purchases, reports and profitability (Phases 15.2 to 15.7)

- A purchase is an `entry` movement and its lot. Supplier and link to the cancelled purchase are columns of `stock_movements`; the status is computed, never stored. The lots of a purchase, corrected ones included, share its `fifo_seq`.
- `cancel_purchase` and `replace_purchase` go through `apply_stock_movement` like every other change, take only from the purchase's own lots, and compare the remaining quantity with what the owner saw.
- Reports are read-only SQL functions (security invoker): figures are computed in the database, and the app checks and displays them. Profit uses only `sale_item_costs.cost_status = 'complete'`.
- The device queues purchases and losses like other movements; reports and corrections need a connection.

Details and rules: README, section C, "Purchases, stock reports and profitability (Phases 15.2 to 15.7)".
