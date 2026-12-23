# CaféManager

> **This file is the permanent source of truth for project continuity.**
> Every development session must start by reading it completely and end by updating it.
> It must always describe the **real, verified** state of the codebase, not the planned one.

**Last updated:** 2026-12-23 · **Source of truth:** GitHub `main`, and the local folder `C:\Users\MSI\Desktop\gestion-cafe` on the owner's PC (pull before working) · **Current phase:** Phase 15 complete in the code (15.2 to 15.7: purchases, stock management, movement history, statistics, profitability). Its two new migrations are **applied to the live project and verified** (2026-12-23, `COMPLET`), and the work is in a pull request (branch `claude/phase-15-achats-stock-rentabilite`), **not merged** yet. **Not yet production-ready:** physical-device tests are still missing · **Next task:** see [J. Next Steps](#j-next-steps)

---

## Developer guide (start here)

### What CaféManager is
A French mobile app (Android, iOS, plus a web build used for testing) for **one café owner**: record sales at the counter, even without Internet, keep track of the stock, follow revenue and best sellers, close each business day and share the day's PDF report. Currency **TND, shown as "5.250 DT"** (amounts stored as integer millimes), business time zone **Africa/Tunis**, interface in French. Backend: Supabase (PostgreSQL, Auth, Row Level Security).

### Features
| Area | What it does |
|---|---|
| Sign-in | Email + password for the single owner (account created in the Supabase dashboard; no sign-up screen). Session kept on the device in secure storage (Android Keystore / iOS Keychain); every screen except Connexion is protected. |
| Produits et catégories | Create, edit, reorder, deactivate products and categories; prices typed in DT, stored in millimes, max 10 000 DT. |
| Vente | Product grid → sale sheet → confirmation. Every sale is saved on the device first, then sent to the server (works offline). |
| Accueil / Stats | Today vs yesterday; today, this week, this month or custom period with comparisons, charts, product and category figures. Then known cost of sales, gross profit and margin, stock value, purchases, losses, and charts by day and month (Phase 15). |
| Historique | Sales by day, details, cancellation with reason (not on a closed day), filters (period, status, product, sale number) with a summary. |
| Clôture | Review the day's figures, confirm once; the closing is stored as a frozen snapshot with an integrity fingerprint; history of closings; French A4 PDF to share or save. Warns before closing when sales of that day are still on the device (waiting or refused), because they can no longer be added afterwards. |
| Stock | Optional, per product: quantity, unit, minimum; table with value, known or unknown cost, last movement and status; losses, other exits, corrections after a count; automatic deduction by sales and restoration by cancellations; low-stock, out-of-stock, unknown-cost and anomaly alerts; consumption. Products without tracking are sold exactly as before. |
| Achats | Each purchase (quantity, unit price or total, date, supplier, invoice, note) is a lot with its own cost, used first in, first out. History, detail, status, safe correction and cancellation. Works offline. |
| Historique des mouvements | Every stock movement with its cost and origin; filters by period, product, category and type; search; detail with the lots used. |
| Rentabilité | Sales, costs, gross profit and margin, by product and category, with how reliable each figure is. Net profit is shown as not available: charges are not entered in the app. |
| Synchronisation | Connection state, sales and stock movements waiting to be sent, operations refused by the server ("Action requise", kept unchanged), manual "Synchroniser maintenant". |
| Notifications | Optional local notifications (sync result, Action requise, pending reminder, daily closing reminder at a chosen Tunis time, stock alerts). Off until the owner turns them on. |

### Technology stack
Expo SDK 58 (managed workflow, Continuous Native Generation: no `android/` or `ios/` folders in git), React Native 0.88, React 19.3, TypeScript 6 (strict), Expo Router, Supabase JS v2, expo-sqlite (offline queue and session storage), expo-network, expo-crypto, expo-print / expo-sharing / expo-file-system (PDF), expo-notifications. Tests: Jest (jest-expo) for the app, PGlite (PostgreSQL in WebAssembly) for the SQL. Full list in section C.

### Architecture in one paragraph
Screens live in `src/app/` (Expo Router; tabs in `src/app/(tabs)/`), reusable UI in `src/components/`, all business logic in `src/lib/` (pure, unit-tested modules plus thin `api.ts` files that call Supabase). The database is the authority: clients can only **read** sales, sale lines, closings and stock; every write goes through SQL functions (`record_sale`, `cancel_sale`, `close_day`, `configure_stock`, `record_stock_movement`) that recompute totals, check the owner, the limits and closed days. RLS limits every table to `owner_id = auth.uid()`. Offline, sales and stock movements wait in one local SQLite queue and are resent with the same UUID until the server answers (the server ignores a UUID it already has). Details: section C and [docs/architecture.md](docs/architecture.md).

### Install and run (development)
Requirements: Node.js 20+ (tested with Node 24), npm, the **Expo Go** app on an Android or iOS phone, and a Supabase project (see below).
```bash
git clone https://github.com/yessinebenabdallah04-netizen/gestion-cafe.git
cd gestion-cafe
npm install
cp .env.example .env        # then fill the two values (see "Environment configuration")
npx expo start              # scan the QR code with Expo Go; press w for the web build
```
Every native module used is included in Expo Go, so no development build is needed to work on the app.

### Environment configuration
Only two variables, both **public** (they are embedded in the app):

| Variable | Value |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` (*Project Settings → Data API*) |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | the **publishable** key `sb_publishable_…` (or the legacy anon key) |

- Development: put them in `.env` (git-ignored; only `.env.example` is committed). Restart with `npx expo start -c` after a change.
- EAS builds run in the cloud and do not see your `.env`: create the same two variables in the EAS project for each environment (`npx eas-cli@latest env:create --environment preview` and `--environment production`, visibility "plain text" or "sensitive"; they are public keys anyway). `eas.json` maps the `preview` and `production` build profiles to those environments.
- Use a separate Supabase project for testing if you need one; production points at the owner's project.
- **Never** use the secret key (`sb_secret_…`) or the `service_role` key anywhere in the app: `src/lib/supabase-config.ts` refuses them and the app would not start.

### Supabase setup and database migrations
The schema is in `supabase/migrations/` and must be applied **once, in file-name order**:
1. `20261211120000_initial_schema.sql` — tables, RLS, sale functions, default categories trigger
2. `20261211130000_auth_hardening.sql` — removes dangerous default grants, limits profile updates
3. `20261211140000_catalog_rules.sql` — price cap 10 000 DT
4. `20261211150000_sales_rules.sql` — sale limits in `record_sale`
5. `20261211160000_stats_report.sql` — statistics in one request
6. `20261211170000_daily_closing.sql` — closing snapshot, fingerprint, closed-day guards
7. `20261211180000_sales_history.sql` — history filters (read-only)
8. `20261221120000_stock_management.sql` — stock settings, movement journal, stock check in `record_sale`, restoration in `cancel_sale` (Phase 14)
9. `20261222120000_stock_lots_fifo.sql` — purchase lots, FIFO costs of sales, restoration to the original lots (Phase 15.1; needs file 8)
10. `20261223120000_purchases_losses.sql` — losses, supplier, cancellation and correction of a purchase (Phase 15.3 / 15.4; needs file 9)
11. `20261223130000_profit_reports.sql` — read-only reports: stock, purchases, movements, profit (Phase 15.2, 15.5 to 15.7; needs file 10)

New project: follow "How to set up Supabase" in section C (create the project, run the 11 files in the SQL Editor, turn off public sign-ups, create the owner user **after** the migrations). The live project has all 11 files: files 1 to 7 since 2026-12-11, files 8 (Phase 14) and 9 (Phase 15.1) since 2026-12-22, files 10 and 11 (Phases 15.2 to 15.7) since 2026-12-23 (Tunis time). Files 8 and 9 were confirmed by the owner with read-only checks (file 8: 81 objects as expected; file 9: `COMPLET`, 194 objects as expected, none missing, different or in excess). **Do not run any of them again** (files 8 to 11 stop with an "already exists" error and change nothing).

**Files 10 and 11 on the live project:** applied once each, in order, on 2026-12-23 at the owner's request, after a verified backup and with sales stopped. The read-only verification returned `COMPLET` (218 objects as expected, none missing, different or in excess), and the rows of the 11 tables were identical to the backup. The app version of `main` is expected to keep working with them. On another project, **install the Phase 15 app version only after both files:** before that, its new screens say that the function is not installed, and a loss would be refused.

Deploying a future migration safely:
1. Add a new file `supabase/migrations/<YYYYMMDDHHMMSS>_<name>.sql`; never edit a file that is already applied.
2. Add SQL checks in `supabase/tests/` and run `npm run test:db` until everything passes.
3. Back up first: *Database → Backups* (the Free plan has no point-in-time restore; export the data or take a manual dump if it matters).
4. Paste the file in *SQL Editor* and run it once (or use `supabase db push` with the Supabase CLI linked to the project). Check the result in *Table Editor / Database → Functions*.
5. Never run `supabase/tests/*.sql` on the real project: they create and delete test data. `supabase/reports/*.sql` are read-only and meant for it: run `opening_lots_preview.sql` after file 8 and **before** file 9 to review the cost each product would get.

### Commands
| Command | What it does |
|---|---|
| `npx expo start` | Development server (Expo Go / web) |
| `npm run typecheck` | TypeScript check (`tsc --noEmit`) |
| `npm run lint` | ESLint (`expo lint`) |
| `npm test` | App unit tests (Jest) |
| `npm run test:db` | All migrations + SQL checks in PGlite (no Docker or PostgreSQL needed) |
| `npm run check` | typecheck + lint + unit tests |
| `npx expo-doctor` | Expo dependency and configuration check |
| `npx expo export --platform web` | Production web build into `dist/` |

### Offline mode and notifications
See "Offline mode and synchronisation (Phase 10)" and "Notifications and reminders (Phase 11)" in section C: SQLite schema, sync workflow, conflict handling, permission flow and platform limits. To test offline on a phone: make a sale in airplane mode, close and reopen the app, turn airplane mode off, then open Synchronisation. To test notifications: Paramètres → Notifications → turn on, set the closing reminder a few minutes ahead, put the app in the background.

### Branding (Phase 13)
The official logo is the owner's CaféManager tile: a white line-drawn cup and saucer with two mint steam lines on a dark green rounded square. It was traced as a vector (94–95 % pixel overlap with the owner's image; same proportions, no redesign) and every asset is rendered from that vector.

| Colour | Hex | Use |
|---|---|---|
| Brand dark green | `#003F2E` | icon background, adaptive icon background, splash background, notification accent |
| Mint (steam) | `#1AE691` | steam lines |
| White | `#FFFFFF` | cup and saucer |

The app's interface keeps its own palette (`#2E7D32` etc., section A). Since Phase 14 the brand green and mint are also used in the Stock section (summary card and "Disponible" badge); the other screens and shared buttons are unchanged.

| File | Size | Content |
|---|---|---|
| `assets/images/icon.png` | 1024×1024 | full-bleed tile without rounded corners (Android legacy icon, iOS icon; the systems round it) |
| `assets/images/android-icon-foreground.png` | 1024×1024 | transparent, symbol only, inside the adaptive-icon safe zone (same size as on the tile once masked) |
| `assets/images/android-icon-background.png` | 1024×1024 | solid `#003F2E` |
| `assets/images/android-icon-monochrome.png` | 1024×1024 | white symbol, for Android 13+ themed icons |
| `assets/images/splash-icon.png` | 1024×1024 | transparent symbol with margin (not cut by Android 12+ circular splash masks), shown at `imageWidth` 240 on `#003F2E` |
| `assets/images/notification-icon.png` | 96×96 | white symbol on transparent (Android status bar) |
| `assets/images/favicon.png` | 48×48 | rounded tile (web) |
| `assets/brand/cafemanager-tile.svg`, `cafemanager-symbol.svg` | vector | sources of all the above |

The launcher icon contains no text. To regenerate an asset, render the SVG at the size above (any SVG-to-PNG tool) and keep the same viewBox margins.

### Android configuration
- Name **CaféManager**, package `tn.cafemanager.app` (reverse domain; it cannot change once published on Google Play), version `1.0.0`, `versionCode` managed by EAS (`appVersionSource: remote`, `autoIncrement` on production builds).
- Permissions in the final manifest: `INTERNET`, `ACCESS_NETWORK_STATE` and `ACCESS_WIFI_STATE` (connection state, expo-network), `VIBRATE`, `RECEIVE_BOOT_COMPLETED` (keeps scheduled reminders after a restart) and `POST_NOTIFICATIONS` (Android 13+, asked only when the owner turns notifications on). Removed with `android.blockedPermissions`: `SYSTEM_ALERT_WINDOW`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE` (the PDF is written in the app's own storage and shared through the share sheet).
- Secure storage is excluded from Android backups (expo-secure-store backup rules), because its Keystore keys cannot be restored on another device.
- No Face ID text on iOS (`faceIDPermission: false`): secure storage is used without biometrics.

### Session security (Phase 13)
On Android and iOS the Supabase session (access and refresh tokens) is stored with **expo-secure-store** (Android Keystore-encrypted storage, iOS Keychain with `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`), split into chunks of 1 800 characters because a session is larger than one secure value should be (`src/lib/auth/sessionStorage.ts`). The first launch after the update moves an existing session from the old expo-sqlite localStorage into secure storage and deletes the old copy, so the owner stays signed in. Sign-out deletes every chunk. On the web the browser's localStorage is still used (secure storage does not exist there). Passwords are never stored. The offline database never held tokens.

### Production build (EAS)
`eas.json` defines two profiles (validated with EAS's own `@expo/eas-json`): **preview** builds an installable **APK** (internal distribution), **production** builds an **AAB** for Google Play. Builds need a free Expo account; nothing has been built or submitted yet.
```bash
npx eas-cli@latest login                 # your Expo account (free)
npx eas-cli@latest init                  # creates the EAS project, adds its id to app.json (commit that change)
# The two PUBLIC values, once per environment (same values as in your .env):
npx eas-cli@latest env:create --environment preview --name EXPO_PUBLIC_SUPABASE_URL --value https://<project-ref>.supabase.co --visibility plaintext
npx eas-cli@latest env:create --environment preview --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value <sb_publishable_...> --visibility plaintext
# (repeat both with --environment production before a store build)
npx eas-cli@latest build --platform android --profile preview      # APK: download link / QR code at the end
npx eas-cli@latest build --platform android --profile production   # AAB for Google Play
npx eas-cli@latest build --platform ios --profile production       # needs an Apple Developer account
```
- The first Android build asks to generate a keystore: answer yes; EAS keeps it (needed for every future update of the app).
- Install the preview APK: open the build link on the phone (or scan the QR code), download, allow "install unknown apps" for the browser when Android asks, open the file.
- Never put the secret / service_role key in EAS variables; only the two public values.
- Change `version` in `app.json` for each public release (shown at the bottom of Paramètres).

### Deployment preparation checklist
- [x] App icon, adaptive icon, themed (monochrome) icon, notification icon and splash from the owner's logo (Phase 13).
- [x] Session tokens in secure storage on Android / iOS (Phase 13).
- [ ] Expo account, `eas init`, EAS environment variables (owner).
- [ ] Test a `preview` APK on at least one physical Android phone: icon and splash, sign-in, session kept after closing the app and after a phone restart, sign-out, sales, airplane mode + sync, closing + PDF share sheet, notifications (permission, reminder, taps), themed icon on Android 13+.
- [ ] Same on an iPhone (TestFlight) if iOS is published.
- [ ] Supabase: public sign-ups off (done), owner account only, Free-plan limits acceptable (the project pauses after a week without activity on the Free plan).
- [ ] Privacy policy URL and store listing texts, screenshots, contact e-mail — must come from the owner (not invented here).
- [ ] Google Play Console account (one-time fee) and/or Apple Developer Program (yearly fee) — owner's decision and payment.

### Release checklist (each release)
1. `npm run check`, `npm run test:db`, `npx expo-doctor` all green.
2. New migrations applied to production (see above), after a backup.
3. Bump `version` in `app.json`; commit and push.
4. `eas build --profile production` for each platform; install the build on a phone and smoke-test.
5. `eas submit` (Play internal testing / TestFlight first), then promote to production in the store consoles.
6. Tag the commit (`git tag v1.0.0 && git push --tags`) and note the release in section G.

---

## Session protocol (mandatory)

**At the start of every session**

1. Read this README completely.
2. Inspect the actual project state (`git log`, folder tree, `package.json`, source files).
3. Compare the real code with the progress tracker in section E.
4. Identify what changed since the last README update.
5. Identify the current development phase.
6. Resume from the exact point where development stopped. Never restart the project, never recreate an existing feature without checking, never assume a previous session finished a task without verifying it.

**Before ending every session**

1. Update this README (sections D, E, F, G, I, J at minimum).
2. Update the progress tracker; tick a box only when the feature is implemented **and** verified.
3. Record completed tasks and files created / modified / deleted in the changelog (section G).
4. Record bugs, remaining problems, test commands and their **actual** results.
5. Update the current phase and write the exact next task.
6. Never delete earlier changelog entries.

**Development quality rules**

- Follow the specification (`CafeManager_Cahier_des_charges_Claude.pdf`, French). Work phase by phase in small, verifiable steps; do not build the whole app at once.
- Clean, modular code; no unrequested features; no unnecessary complexity.
- No fake production data; demo/seed data must be clearly separated.
- Never expose secrets (never ship the Supabase `service_role` key in the app; keep `.env` out of git).
- Run TypeScript, lint, tests and build after each change; record the results here.
- Explain important technical decisions in section I.

---

## A. Project Identity

| Item | Value |
|---|---|
| **Name** | CaféManager |
| **Objective** | A simple, fast and reliable mobile app that lets a café owner record every sale, follow revenue in real time and analyse each product's performance. Since Phase 14 it can also track the stock of the products the owner chooses. |
| **Description** | Sales management app for **one café**. The owner records sold products manually, product by product, using large product buttons. The app computes quantities, revenue, percentages and rankings automatically, keeps a history, and produces daily closing reports exportable as PDF. |
| **Target users** | A single café owner (one account, one café). No multi-user / multi-account management in the MVP. |
| **Platforms** | Android and iOS, from a single codebase. |
| **Language / currency** | French UI at first; Tunisian dinar (TND / DT). |
| **Main technologies** | React Native 0.88 + Expo SDK 58, TypeScript 6, Expo Router, StyleSheet theme tokens. Supabase (PostgreSQL schema + supabase-js client). Planned: Supabase Auth screens, SQLite offline store, Expo Print / Sharing (PDF). Charts are drawn with plain views (no chart library, see section I). |

### Design identity (mandatory palette)

| Colour | Hex | Usage |
|---|---|---|
| White | `#FFFFFF` | Main background, cards and surfaces |
| Green (primary) | `#2E7D32` | Primary actions, validation, positive indicators |
| Light green | `#EAF4EA` | Secondary backgrounds, selected states |
| Dark brown | `#3E2723` | Titles, strong text, navigation and accents |
| Secondary brown | `#5D4037` | Details and secondary elements |

UX principles from the spec: professional, sober and warm design (not generic or overloaded); large sale buttons for fast phone use; simple navigation (Home, Sales, Statistics, History, Settings); readable typography, accessible contrast; loading / error / empty states; support for Android and iOS screen sizes. Do not add other dominant colours.

---

## B. Main Objective

The café owner **manually registers every product sold**. From those records the application automatically calculates:

- Daily total revenue.
- Quantity sold per product.
- Revenue generated by each product.
- Percentage contribution of each product to total revenue.
- Best-selling products.
- Least-selling products (among active products; products with zero sales are flagged).
- Daily, weekly, monthly and custom-period statistics.
- Daily closing reports (exportable as PDF and shareable).

**Revenue = gross revenue (chiffre d'affaires brut), not net profit.** Since Phase 15.1 the purchase cost of sales is recorded (FIFO); gross profit is shown in Statistiques and Rentabilité (Phases 15.6 and 15.7). Net profit (salaries, rent…) stays out of scope: the app says it is not available.

**Inventory was not part of the MVP** (Phases 1–13). The owner asked for it in Phase 14; it is optional per product (see "Inventory management" in section C).

### Functional scope (from the spec)

- **Products:** create, edit, deactivate. Fields: name, category (café, boisson gazeuse, eau, thé, jus, autre), price in DT, optional image, active/inactive. A deactivated product can no longer be sold but stays in past reports.
- **Sales (cash register screen):** product grid of large buttons/cards; choose product, set quantity, add several products to the same sale, check total, confirm. Line total = quantity × unit price. Date and time recorded. Multi-line sales. View a sale. Cancel with confirmation, keeping a trace. Dashboard updates immediately after validation.
- **Dashboard:** today's total revenue, total quantity sold, number of transactions, best and least-selling product, revenue trend.
- **Product statistics:** quantity, revenue and % contribution per product; filters by day, week, month, custom period.
- **History:** transaction list with number, date/time, products, quantities, unit prices, total, status; period filters. Cancelled sales stay visible but are excluded from calculations.
- **Daily closing + PDF:** close a day; report with total revenue, quantities and revenue per product, percentages, ranking and transaction count; export as PDF and share. Only one closing per day.

### Screens to build

| Screen | Essential content |
|---|---|
| Login | Email, password, validation, persistent session |
| Home / Dashboard | Today's revenue, quantities, transactions, top products, chart |
| New sale | Product grid, quantity, cart, total, confirmation |
| Products | List, search, categories, add, edit, deactivate |
| Statistics | Date filters, revenue per product, percentages, rankings |
| History | Sales list, details, statuses, filters |
| Closing | Day summary, confirmation, PDF export |
| Settings | Profile, currency, preferences, logout |

### MVP acceptance criteria

| Scenario | Expected result |
|---|---|
| Create "Café Direct" at 1.500 DT | Product created and visible on the register |
| Sell 3 coffees | Line total = 4.500 DT |
| Sell 2 drinks at 2.000 DT | Line total = 4.000 DT |
| Both previous sales | Total revenue = 8.500 DT |
| Change the coffee price | Old sales keep the 1.500 DT price |
| Cancel a sale | Revenue and quantities recalculated correctly |
| Product never sold | Shown with 0 sales and 0 DT |
| Use the app offline | Sale kept locally and synced later without duplicates |
| Close the same date twice | Second closing refused, or explicit controlled reopening |

---

## C. Technical Architecture

The full architecture, folder tree, decisions, data model, sync strategy, test plan and risks are in **[docs/architecture.md](docs/architecture.md)**. Summary:

### Frontend (implemented: Phases 1–2, 4–10)
- Expo SDK 58 (managed workflow, React Native 0.88, React 19.3), TypeScript strict, `@/` alias to `src/`.
- Expo Router: root stack (`src/app/_layout.tsx`) with bottom tabs Accueil, Vente, Stats, Historique, Stock, Paramètres, plus Historique des mouvements (`mouvements`), stack screens Produits, Clôture, Historique des clôtures (`clotures/index`) and one closing (`clotures/[date]`).
- Design system in `src/theme` (palette, spacing, typography) and `src/components/ui` (AppText, Button, Card, Screen, StatCard, Empty/Loading/Error states). Styling with `StyleSheet` and theme tokens, **not NativeWind** (see section I).
- Business helpers in `src/lib`: `money.ts` (integer millimes) and `dates.ts` (Africa/Tunis business dates).
- Catalog (Phase 5) in `src/lib/catalog`: `validation.ts` (pure form validation, price in DT parsed to integer millimes, accent/case-insensitive duplicate check, filtering/sorting, French error messages for database codes), `api.ts` (Supabase calls; never sends `owner_id`, the database fills it from the session), `useCatalog.ts` (load, retry, run an operation and update the list). Screen `src/app/produits.tsx` with forms in `src/components/catalog`; new UI components `TextField`, `Chip`, `FormSheet`.
- Sales (Phase 6) in `src/lib/sales`: `cart.ts` (pure cart rules: add / quantity / remove, integer-millimes subtotals and total, limits 999 per line and 50 lines, sync with the latest catalog, `record_sale` payload with name and price snapshots), `checkout.ts` (records a cart at most once, see section I), `messages.ts` (French errors, retry rule, day grouping and Tunis time for the history), `api.ts` (`record_sale` / `cancel_sale` RPC, paged reads), hooks `useCheckout.ts` and `useSales.ts`. Screens `src/app/(tabs)/vente.tsx` (product grid → sale sheet → confirmation) and `src/app/(tabs)/historique.tsx` (sales by day, details, cancellation) with components in `src/components/sales`; new UI component `Notice`. `src/lib/errors.ts` detects network failures (shared with the catalog).
- Statistics (Phase 7) in `src/lib/stats`: `periods.ts` (day / week Monday–Sunday / month / custom range of 1–366 days, all in Africa/Tunis business dates; comparison periods; French titles; JJ/MM/AAAA parsing and validation), `report.ts` (checks the `stats_report` answer — integers only, never floating-point money — and computes average sale, changes vs the previous period, best / least / unsold products, sorting, chart points by hour / day / week / month), `api.ts` (one `stats_report` call per period), `messages.ts` (French errors, gross-revenue notice), hooks `useStatsReport.ts` (ignores late answers after a period change, quiet refresh) and `useFocusRefresh.ts` (refresh when the tab comes back, no duplicate request on first open). Screens `src/app/(tabs)/index.tsx` (Accueil: today vs yesterday) and `src/app/(tabs)/statistiques.tsx` (periods, charts, products, categories) with components in `src/components/stats` (`BarChart`, `KpiGrid`, `ChangeBadge`, `PeriodSelector`, `RangeSheet`, `ProductPerformance`, `CategoryPerformance`, `ShareRow`). `StatCard` gained an optional footer and `Screen` an optional pull-to-refresh.
- Daily closing (Phase 8) in `src/lib/closing`: `closing.ts` (summary to review built from `stats_report`, the figures sent with the closing, parsing of stored closings with their snapshot and integrity flag, café name rules), `api.ts` (`fetchClosingDay` = stored closing, live figures and café name in parallel; `closeDay` via the `close_day` RPC then read back; paged history; café name read/save on the owner's profile), `pdf.ts` (pure French A4 HTML report, amounts from integer millimes in DT, Tunis times, HTML escaped), `share.ts` (expo-print → PDF file named `Cloture-AAAA-MM-JJ.pdf` with expo-file-system → expo-sharing share sheet; on the web the browser print dialog), `messages.ts` (French errors: already closed, sales changed since the review, network, session), hooks `useKeyedData.ts` (ignores late answers, quiet refresh) and `useClosings.ts`. Screens `src/app/cloture.tsx` (day ‹ ›, review, confirmation sheet, stored closing), `src/app/clotures/index.tsx` (history) and `src/app/clotures/[date].tsx` (one closing) with components in `src/components/closing` (`ClosingSummaryView`, `ClosingDetails`, `ConfirmCloseSheet`, `DayNavigator`, `CafeNameCard`). Paramètres gained the café name field and a link to the history.
- Sales history filters (Phase 9) in `src/lib/sales/filters.ts` (pure: date presets Aujourd'hui / Hier / Cette semaine / Ce mois / Période personnalisée turned into inclusive Africa/Tunis business-date ranges, status filter, sale-number parsing (empty = no search, letters refused without a request), product choice, the RPC parameters and a stable key per filter set, active-filter labels, remove one / reset all, empty-result messages, summary parsing in integer millimes). `api.ts` gained `fetchFilteredSales` (one page through `filtered_sales`, newest first), `fetchHistorySummary`, `fetchHistoryProducts` and `isDayClosed`; `useSales(filterKey)` reloads from page one when the filters change and ignores late answers. Historique (`src/app/(tabs)/historique.tsx`): search field (runs only on submit), "Filtres" button with the number of active filters, removable chips, "Réinitialiser les filtres", the summary card and the list grouped by day; `HistoryFilterSheet` (period, custom dates JJ/MM/AAAA, status, product list incl. deactivated products and the names they were sold under) and `HistorySummaryCard`. `SaleDetailSheet` hides "Annuler la vente" on a closed day and says why.

### Backend (implemented: Phases 3–9, SQL tests run with PGlite on the PC and PostgreSQL 16 in the cloud copy)
- Supabase (PostgreSQL + Auth). RLS on every table with `owner_id = auth.uid()`. Only the public anon key in the app.
- Migration: `supabase/migrations/20261211120000_initial_schema.sql`. Tables `profiles`, `categories`, `products`, `sales` (device-generated UUID primary key), `sale_items` (name and price snapshots), `daily_closures` (unique per owner and business date). Money columns are `bigint` millimes.
- Sales are written only through functions: `record_sale(jsonb)` (idempotent on the sale UUID, recomputes totals, refuses closed days), `cancel_sale(uuid)` (idempotent). Read functions: `product_stats(from, to)` (includes zero-sale products, shares in basis points) and `daily_summary(from, to)` (includes empty days). `close_day(date)` builds the closing once per date.
- A new owner automatically gets a profile and the 6 default categories (Café, Boisson gazeuse, Eau, Thé, Jus, Autre).
- Migration `supabase/migrations/20261211130000_auth_hardening.sql` (Phase 4): removes TRUNCATE / REFERENCES / TRIGGER from `anon` and `authenticated` (Supabase grants them by default and TRUNCATE ignores RLS), and limits profile updates to `display_name` and `cafe_name`.
- Migration `supabase/migrations/20261211140000_catalog_rules.sql` (Phase 5): product price at most 10 000 DT (`price_millimes <= 10000000`), the same limit as the form. The catalog rules it relies on were already in the initial schema: owner-only RLS, unique names per owner (case-insensitive), a sold product cannot be deleted, a non-empty category cannot be deleted, a product can only use a category of the same owner.
- Migration `supabase/migrations/20261211150000_sales_rules.sql` (Phase 6): `record_sale` now also refuses more than 999 units per line, more than 50 lines, a unit price above 10 000 DT, the same product twice in one sale, a blank name snapshot and a sale dated more than 10 minutes in the future; table checks `quantity <= 999` and `unit_price_millimes <= 10000000` on `sale_items`. Everything else is unchanged (idempotent on the sale id, totals recomputed on the server, closed days refused, owner's products only, execute granted to `authenticated` only).
- Migration `supabase/migrations/20261211160000_stats_report.sql` (Phase 7): `category_stats(from, to)` (every category, zeros included, share in basis points), `hourly_summary(from, to)` (24 Africa/Tunis hours) and `stats_report(from, to, prev_from, prev_to)` which returns in **one request** the period totals, the comparison-period totals, one row per day, sales per hour, per-product and per-category quantity / revenue / share. Validated sales only; cancelled sales only as a count. Periods of 1 to 366 days (refused otherwise, French messages). All three are `security invoker` with an explicit `owner_id = auth.uid()` filter, so RLS applies; `anon` cannot execute them. `daily_summary` and `product_stats` are reused unchanged.
- Migration `supabase/migrations/20261211170000_daily_closing.sql` (Phase 8): `daily_closures` gains `average_sale_millimes`, `snapshot` (café name, totals, average, products, categories, hours at closing time) and `integrity_sha256`. `close_day(date, expected_sales, expected_revenue, expected_cancelled)` (security definer, same per-owner lock as `record_sale` / `cancel_sale`) computes every figure from `stats_report`, refuses a future date, a second closing (`23505`) and figures that changed since the owner's review (`CM001`), then stores the snapshot and its fingerprint. `closure_intact(row)` recomputes the fingerprint (computed field `closure_intact` in the API). Triggers: `daily_closures_guard` refuses any update and any delete of a closing (except account deletion, or an administrator who sets `cafemanager.allow_closure_delete = 'on'` in the transaction); `sales_closed_day_guard` refuses inserting or changing a sale of a closed day, even by direct SQL. `cancel_sale` now takes the same per-owner lock. Clients still have read-only access to `daily_closures`.
- Migration `supabase/migrations/20261211180000_sales_history.sql` (Phase 9, read-only, no table change): `filtered_sales(from, to, status, sale_number, product_id)` returns the owner's sales matching every given filter (null = no filter; business dates inclusive; product = sales with at least one line of that product) as `sales` rows, so PostgREST pages and orders them; `sales_history_summary(same filters)` returns completed / cancelled counts, gross revenue, items and average sale (completed sales only, integer millimes, average rounded half up) plus, with a product filter, that product's quantity and revenue; `history_products()` lists the products that appear in sales (active or deactivated) with the names they were sold under. All three are security invoker with `owner_id = auth.uid()`, so RLS applies; `anon` cannot execute them. New index `sale_items_owner_product_sale_idx (owner_id, product_id, sale_id)` for the product filter.
- Client: `src/lib/supabase.ts` (session persisted with expo-sqlite localStorage, browser localStorage on web). `src/lib/supabase-config.ts` checks the two variables and explains in French what is wrong: missing/placeholder, URL that is not `https://<project>.supabase.co` (dashboard address, path, http), key that is neither publishable nor anon, and always refuses secret / service_role keys.

### Authentication (Phase 4)
- `src/lib/auth/AuthProvider.tsx`: restores the stored session at launch, follows `onAuthStateChange`, refreshes tokens only while the app is in the foreground on Android/iOS, `signIn` (email + password) and `signOut` (scope `local`: works offline, ends the session on this device).
- `src/lib/auth/messages.ts`: login form validation and French messages for wrong credentials, unconfirmed account, rate limit, network failure, server error.
- `src/app/_layout.tsx`: `Stack.Protected` guards. Signed out (or Supabase not configured): only `/login` is reachable; any other URL redirects there. Signed in: `/login` is unreachable. A loading screen shows while the session is restored.
- `src/app/login.tsx`: login screen (show/hide password, field errors, error banner, loading button, configuration message). Paramètres has an Account card with the signed-in email and a two-step "Se déconnecter".
- No sign-up screen: the single owner account is created in the Supabase dashboard, and public sign-ups should be turned off there.

### Live Supabase project (configured 2026-12-11)
- Project `cafemanager`, organisation YESSINE, **Free plan**, region **Central EU (Frankfurt, eu-central-1)**, created from the dashboard. Created with "Grant API access to new tables automatically" and "Enable RLS automatically" **off**: the migrations grant exactly what clients need and enable RLS themselves.
- Both migrations applied once, in order, from the SQL Editor (content checked byte-identical to the repo files by SHA-256 before running).
- Verified in the database: 6 tables with RLS on, 7 policies, 8 functions, `on_auth_user_created` trigger, no TRUNCATE/REFERENCES/TRIGGER for anon/authenticated, profile updates limited to `display_name`/`cafe_name`.
- Authentication: public sign-ups **disabled** (the signup API answers `signup_disabled`); one owner account created in the dashboard with auto-confirm, which received its profile and the 6 default categories.
- The local `.env` on the owner's PC holds the Project URL and the **publishable** key. It is git-ignored and never committed. The database password was generated by Supabase and is not stored anywhere in the project (reset it in *Project Settings → Database* if ever needed).

### How to set up Supabase (owner, for a new project)
1. Create a project on supabase.com (region close to Tunisia, e.g. Frankfurt or Paris).
2. Open *SQL Editor → New query*, paste `supabase/migrations/20261211120000_initial_schema.sql`, *Run*; then the same with each following file of `supabase/migrations/` (9 files, see the Developer guide). Run each **once, in file-name order**. Never run the files in `supabase/tests/` on the real project.
3. *Authentication → Sign In / Providers*: turn off "Allow new users to sign up" (single owner).
4. Copy `.env.example` to `.env` and fill `EXPO_PUBLIC_SUPABASE_URL` (*Project Settings → Data API*) and `EXPO_PUBLIC_SUPABASE_ANON_KEY` (*Project Settings → API Keys*: publishable key, or legacy anon key). Never the secret / service_role key. Restart with `npx expo start -c`.
5. *Authentication → Users → Add user → Create new user*: the owner's email and password, "Auto Confirm User" ticked. Create it **after** step 2 so the profile and 6 default categories are created automatically.

### Offline mode and synchronisation (Phase 10)
**Architecture.** Every confirmed sale, online or offline, is first written to a local SQLite database on the device (`expo-sqlite`, file `cafemanager-offline.db`), in one transaction, then sent to the server by a persistent queue. There is no second sale path: the Phase 6 `checkout.ts` / `useCheckout.ts` were replaced by this queue (same guarantee, now also across app restarts). Code in `src/lib/offline/`:
- `sqlDb.ts` — tiny SQL interface (run / all / first / transaction with BEGIN IMMEDIATE … COMMIT / ROLLBACK, all statements serialised), so the same code runs on `expo-sqlite` (`expoDb.ts`) and on Node's `node:sqlite` in the tests (`testDb.ts`).
- `schema.ts` — versioned schema (`PRAGMA user_version`, one transaction per migration; add a new entry to `MIGRATIONS` for a change, never edit an old one).
- `store.ts` — catalog cache, sale queue (validation, integer totals, Tunis business date, snapshots), queue states.
- `classify.ts` — what to do with a server answer (retry, wait for sign-in, or "Action requise"), French messages, retry delays.
- `sync.ts` — the synchronisation engine (no React).
- `OfflineProvider.tsx` — connection (`expo-network`), triggers, `recordSale`, `syncNow`; `useSaleCatalog.ts` / `catalogSource.ts` — Vente products online or from the device; `status.ts` — the displayed state.

**SQLite schema (version 1).** No password, access token or key is stored there (the Supabase session stays in the Supabase client's own storage); the only personal data is the owner id (a UUID) that separates two accounts on one device.
- `meta(key, value)` — device id (random UUID), last successful sync per owner, measured clock offset.
- `cached_categories(owner_id, id, name, sort_order)`, `cached_products(owner_id, id, category_id, name, price_millimes, is_active)`, `catalog_cache_info(owner_id, updated_at)` — the last valid catalog downloaded from Supabase, replaced in one transaction (an invalid download is refused and the previous copy kept).
- `local_sales(id, owner_id, device_id, seq, sold_at, business_date, total_millimes, item_count, status, created_at, attempts, last_attempt_at, next_attempt_at, last_error_code, last_error_message, synced_at, server_sale_number, server_business_date, server_total_millimes)` — `id` is the sale UUID generated before saving and reused for every attempt; `seq` keeps the order; `status` is `pending`, `syncing`, `synced` or `rejected`.
- `local_sale_items(id, sale_id, line_no, product_id, product_name, unit_price_millimes, quantity, subtotal_millimes)` — name and price snapshots at sale time; CHECK constraints repeat the Phase 6 limits (quantity 1–999, price 1 millime–10 000 DT, name 1–80 characters, subtotal = quantity × price, one line per product, 50 lines at most checked before saving).

**Synchronisation workflow.**
1. Vente → review → "Confirmer et enregistrer": the sale (UUID, Tunis date, integer totals, snapshots) is saved locally and queued in one transaction. If the app closes now, the sale is still there.
2. Online: the queue is sent right away (`record_sale`, the existing server function); the screen says "Vente n° … enregistrée" only once the server has answered. Offline: "Vente enregistrée sur cet appareil — En attente de synchronisation."
3. The queue runs at start-up, when the connection comes back, when the app returns to the foreground, every 15 s while sales wait, after each sale and with "Synchroniser maintenant" (Synchronisation screen). One run at a time; sales go in the order they were made.
4. A sale is marked `synced` only after the server returned it; the server's number, date and total are stored (a total different from the local one would be reported). Synchronised sales are kept 30 days on the device, then removed (they are on the server).
5. Network error or no answer within 20 s: the sale stays `pending` with the same id; retry after 10 s, 30 s, 1 min, 2 min, 5 min, 10 min, then every 30 min ("Erreur de synchronisation" after 5 failed attempts). A sale waiting for its delay holds back the later ones (order kept); the manual button tries again at once.
6. A run interrupted by a crash or a restart (`syncing`) goes back to `pending` at the next start and is sent again; `record_sale` returns the existing sale for a known id, so nothing is duplicated.
7. After a successful run Accueil, Statistiques and Historique refresh (`syncVersion`).

**Conflict handling.** The server stays the authority: `record_sale` recomputes the Tunis business date from `sold_at`, refuses closed days (Phase 8), future dates, unknown products and invalid lines, and applies RLS. The app never changes a sale's date, amount, names or prices to make it pass.
- Refused by the server (closed day `P0001`, validation `22023`, unknown product `23503`, id of another owner `23505`, other constraint errors) → `rejected`, shown as **Action requise** with the server's reason in French, all original data kept and viewable (Synchronisation and Historique), never sent again automatically or by "Synchroniser maintenant" (the server would refuse in the same way), never counted in revenue, never deleted.
- **Offline sale whose date is rejected:** if the device clock was more than 10 minutes ahead, the server refuses the sale as dated in the future; if its Tunis day has been closed in the meantime, the server refuses it as a closed day. In both cases the sale stays on the device as "Action requise" with its original date and amount; the owner decides what to do (for example record a new sale on an open day). The app measures the device clock against the server's receipt time and warns when it is more than 5 minutes off.
- Session expired (`28000`, `42501`, `PGRST301`/`303`): the queue stops, sales stay `pending`, "Action requise: reconnectez-vous"; they go out after the next sign-in with the same account. Sign-out warns when sales are not yet on the server.
- Owner isolation: each sale and the cached catalog carry the owner id; only the signed-in owner's sales are shown and sent.

**Offline catalog.** Online, Vente loads products from Supabase and saves the copy; offline (or if the server fails), it shows the copy with "Hors ligne : produits et prix enregistrés sur cet appareil (mis à jour le …)". No copy yet → "Connectez-vous à Internet une première fois…". Products and categories are read-only offline; offline cancellation, closing and PDF are not available (they need the server).

**Web setup.** `expo-sqlite` on the web needs the wasm asset type and the COOP/COEP headers: `metro.config.js` (dev server) and the `expo-router` plugin `headers` in `app.json` (hosting).

**How to test offline mode.** On a phone with Expo Go: open Vente once online, turn on airplane mode, make sales (they show "En attente"), close and reopen the app (they are still there), turn airplane mode off (they synchronise in order; Historique and Accueil update). On the web: DevTools → Network → Offline. Automated: `npx jest src/lib/offline` and `npm run test:db` (`offline_sync_test.sql`). No database migration was needed for Phase 10.

### Notifications and reminders (Phase 11)
**Architecture.** Local notifications only, with `expo-notifications` (no push service, no server, no token, no background task). Code in `src/lib/notifications/`:
- `prefs.ts` — preferences and defaults; `rules.ts` — what to notify and when (pure, no Expo import); `controller.ts` — applies the rules with a platform and a key/value store (tested with fakes); `platform.ts` / `expoPlatform.ts` — the system API (Android channels "Synchronisation des ventes" and "Rappels", scheduling, foreground handler, taps); `NotificationsProvider.tsx` — mounted under `OfflineProvider`, watches the device's sales and keeps reminders planned.
- Settings card: `src/components/notifications/NotificationSettingsCard.tsx` in Paramètres.

**What is notified** (never an amount, product name or other sale detail):
- *Synchronisation terminée — N ventes synchronisées.* — sales that had waited (saved offline, or sent at least 2 min after being made) once the server confirmed them. Sales sent right away are not announced (the Vente screen already confirmed them). A stored "already announced up to" time prevents repeats, also after a restart; the first time on a device it starts from now.
- *Action requise — Une vente n'a pas pu être synchronisée. Consultez les détails.* (or "N ventes…", with the total to check) — each refused sale announced once (ids kept on the device). The sale itself is never changed, deleted or retried.
- *Ventes en attente* — one reminder per oldest waiting sale, planned 2 h after it was saved; cancelled as soon as nothing waits (a short network cut never reminds). If the 2 h passed while notifications were off, one reminder is shown when they are turned on (not during a running synchronisation).
- *Rappel — Pensez à effectuer la clôture journalière.* — at the chosen Africa/Tunis time (default 22:00, 15-minute steps), planned as dated notifications for today and the next 6 days (renewed each time the app opens or comes back), whatever the phone's own time zone. Not for a day already closed (checked with the server when online, and right after a closing in the app), never in the past, one per day. It only opens Clôture; closing stays a deliberate action.
- While the app is open, a pending reminder is dropped if nothing waits or a synchronisation is running, and a closing reminder if the day was closed meanwhile.

**Settings** (Paramètres → Notifications): Notifications globales, Notifications de synchronisation (success + Action requise), Rappels de ventes en attente, Rappel de clôture journalière, Heure du rappel de clôture. Stored per owner on the device (SQLite `meta`, key `notif_prefs:<owner>`) and restored after a restart. Defaults: master switch **off** (nothing is asked until the owner turns it on), the four options on, 22:00. Not sent to Supabase: notifications are a property of each phone (permission, schedule), and the database has no place for them (no migration added for this).

**Permission.** Never asked when the app opens. The card explains the benefit; turning on "Notifications globales" creates the Android channels, then asks the system **once** (stored, so it is never asked again after a refusal). Refused or blocked: the switch stays off, a French message explains it and "Ouvrir les réglages du téléphone" opens the system settings. If the permission is removed later, the card says so and nothing is sent. Turning notifications off, or signing out, cancels every planned reminder. The app works the same without notifications.

**Tap navigation.** Sync, Action requise and pending notifications open Synchronisation; the closing reminder opens Clôture on its day (today or earlier, otherwise today). Any other data is ignored. Handled when the app was closed (last response read at start-up), in the background or open; navigation waits for a signed-in owner (protected screens).

**Platform limits (honest).**
- Local notifications remind; they do not synchronise. Sales are only sent while the app runs (Phase 10); there is no background synchronisation.
- Closing reminders are planned 7 days ahead: if the app is not opened for more than a week, they stop until it is opened again. A day closed from another device is only known when this app next talks to the server, so that day's reminder may still appear (it is dropped if the app is open).
- The pending reminder is planned when sales are waiting while the app runs; if the phone is restarted, Android normally keeps scheduled notifications, but some manufacturers' battery savers can delay or drop them. Delivery time is "best effort" (no exact-alarm permission requested).
- Android 13+ asks the notification permission; iOS may answer "provisional". Push notifications are not used, so Expo Go is enough (local notifications are supported there).
- On the web, notifications are not available; the card says so.

**How to test notifications.** On an Android phone with Expo Go (`npx expo start`, scan the QR code): Paramètres → turn on "Notifications globales" (the system asks once) → set the closing reminder 15 min ahead → put the app in the background and wait. Offline sales: airplane mode, sell, come back online after more than 2 min → "Synchronisation terminée". Tap each notification to check the screen it opens. Automated: `npx jest src/lib/notifications`.

### Inventory management (Phase 14)
**Architecture.** The server's stock is the authority. The app reads it and asks for changes; only SQL functions write it, in the same transaction as the sale when there is one. No new dependency.
- Rules (pure, tested) in `src/lib/stock/`: `quantity.ts` (units, exact parsing and display), `stock.ts` (status, summary, shortages, waiting operations, alerts), `validation.ts` (forms), `messages.ts` (French texts), `api.ts` (Supabase calls).
- Device side in `src/lib/offline/`: `stockStore.ts` (stock copy and local movements); `store.ts`, `sync.ts`, `classify.ts`, `status.ts` and `OfflineProvider.tsx` handle sales and movements in one queue.
- Screens: Stock tab `src/app/(tabs)/stock.tsx` (*Gestion du stock*) and `src/app/mouvements.tsx` (*Historique des mouvements*); components in `src/components/stock/`. Stock also appears in Produits (list and product), Vente (tiles, cart), Accueil and Clôture (alert card), Synchronisation, and as a badge on the tab.

**Database** (migration `20261221120000_stock_management.sql`; no existing table or row is changed).
- `product_stock`: one row per product the owner has activated: `tracking`, `unit`, `quantity_milli`, `min_milli`, `per_sale_milli`, `purchase_price_millimes` (optional). **Existing products get no row and no invented quantity**: they stay untracked until the owner activates tracking and types the quantity counted (0 is accepted).
- `stock_movements`: product, signed change, stock after, unit, type (`initial`, `entry`, `exit`, `correction`, `sale`, `sale_cancel`), time, reason, owner, related sale, device. A trigger refuses any update or delete (an administrator can allow a delete with `cafemanager.allow_stock_delete = 'on'` in the transaction). A unique index allows one deduction and one restoration per sale and product. A product with movements cannot be deleted (deactivate it).
- Functions: `configure_stock` (activate, settings, stop), `record_stock_movement` (entry, reduction, correction), `stock_consumption` (quantities used by validated sales), and new versions of `record_sale` and `cancel_sale` with the same signatures. RLS: each owner reads only their own rows; nobody writes the tables directly; `anon` has no access.

**Calculation rules.**
- Quantities are integers in **thousandths of the unit** (0,250 kg = 250), like money in millimes: no rounding drift. Piece, bottle, packet and box accept whole numbers only; kg, g, L and mL accept 3 decimals.
- A sale deducts *quantity sold × "quantité déduite par vente"* (1 by default; for example 0,007 kg of coffee per express). Each sold product has its own stock: there are no recipes sharing an ingredient between products.
- Status: *Rupture de stock* at 0 (or not enough left for one sale), *Stock faible* at or below the minimum, otherwise *Disponible*. Stock never goes below 0.
- Cancelling a sale gives back what **that sale** deducted, read from its own movements, even if the settings changed since. A sale made before tracking gives back nothing. If the unit changed since the sale, even if it was changed back, the stock was counted again in between: nothing is added and the movement says to check the stock. If tracking is stopped, the quantity is given back, and resuming asks for a new count anyway.
- Since Phase 15, the value of the stock comes from the cost of its lots, no longer from the price in the settings.
- Changing the unit, or resuming a stopped tracking, needs a new count.

**Atomicity and duplicates.** `record_sale` takes the per-owner lock, returns the existing sale for a known id, checks every tracked product, then writes the sale, its lines, the deductions and the movements in one transaction: all or nothing. Movements also carry an id made on the device, and a known id returns the recorded movement.

**Offline.**
- Entries, reductions and corrections work offline. Activation, settings and cancellations need a connection.
- Sales and movements share one order (`seq`) and are sent in the order they were made. The local database went to version 3 (version 2: `cached_stock`, `stock_cache_info`, `local_stock_movements`; version 3: order columns); waiting sales and movements are kept by the upgrade.
- Stock shown = last server copy + this device's operations that the copy does not include. Nothing is written into the copy.
- **What came first is decided by a counter, never by the phone's clock** (`nextOrder` in `stockStore.ts`): each stock download and each confirmation by the server takes the next number. A copy is ignored if a later one is stored, or if an operation was confirmed while it was downloading (another download follows).
- **A sale never waits for the stock download.** It is confirmed as soon as the server has answered for the sale itself; the new stock copy arrives afterwards. Stock requests give up after 10 s (`STOCK_TIMEOUT_MS`), and the previous copy stays in use. Confirming the same cart twice records one sale.
- **Policy for offline sales:** a tracked product can be sold up to the stock known on the device, waiting operations included. The server checks again. If another device used the stock meanwhile, the sale is refused as a whole, kept on the device as *Action requise* and not counted; after adding or correcting stock, the owner taps **Renvoyer la vente** (same id, date and amount).
- **A correction never overwrites newer stock:** it carries the stock seen when counting, and the server refuses it if its own stock differs. The owner counts again.
- Refused movements change nothing on the server and stay visible until the owner taps "J'ai vérifié, ne plus afficher".

**Alerts.** Card on Accueil and Clôture, badge on the Stock tab, list "Produits à surveiller", and one local notification when a product *enters* low stock or runs out (switch "Alertes de stock" in Paramètres). The announced conditions are remembered on the device, so an unchanged condition is not announced again, also after a restart. Notifications are computed while the app runs, like the others (Phase 11).

**How to test.** `npx jest src/lib/stock src/lib/offline src/lib/notifications` and `npm run test:db` (`stock_test.sql`).

### Purchase lots and FIFO costs (Phase 15.1)
The screens that use it are described in "Purchases, stock reports and profitability" below.

**Database** (migration `20261222120000_stock_lots_fifo.sql`). `products`, `product_stock`, `sales`, `sale_items`, `daily_closures`, `record_sale`, `cancel_sale` and the statistics functions are unchanged; `stock_movements` only gains a unique constraint.
- `stock_lots`: one row per quantity that entered the stock: product, movement, order (`seq`), source (`purchase`, `opening`, `correction`, `legacy`, `restored`), stock date (`stock_date`), purchase date (null when nobody gave it, never invented), reference, quantity received and remaining, unit cost, total cost, remaining cost, origin of the cost (`cost_source`: `entered`, `recorded_price` = "prix enregistré", `completed`), lot it replaces (`replaces_lot_id`), status (`available` / `exhausted`), creation time. The cost of a lot never changes.
- `stock_lot_allocations`: for each movement, the lots used (negative) or given back (positive), in order, with the exact cost. Final.
- `sale_item_costs`: for each sale line of a tracked product: quantity, stock consumed, unknown part, known cost, status (`complete`, `partial`, `unknown`), total cost (`cogs_millimes`) and cost per unit sold. Final, also after a cancellation: reports must count validated sales only. **A line without a row has an unknown cost** (untracked product, or sale older than this migration).

**Rules.**
- All of it happens in `apply_stock_movement`, the only place where a quantity changes, in the transaction of the sale and under the per-owner lock. For every product, the lots' remaining quantities add up to `product_stock.quantity_milli`.
- **Order:** oldest `stock_date` (the purchase date when known, otherwise the day the quantity was counted or entered), then `fifo_seq` and `seq` (order in which the server recorded the lots). Sales, exits and downward corrections all consume lots; only sales have a cost of sales.
- **Cost of a part of a lot** = remaining cost × quantity ÷ remaining quantity, rounded half up; the last units take what is left. No millime is lost. The lot's total is exact; `unit_cost_millimes` is rounded when a total was given (1 L of milk at 1.400 DT tracked in mL).
- **Costs are decided once, in the order of arrival on the server.** A purchase entered later, even dated earlier, changes no recorded cost.
- **Cancellation** reads the sale's own allocations and gives the same quantities and costs back to the same lots, once. A sale older than lots has no original lot: its quantity comes back as a `restored` lot with the unit cost of the product's opening lot, or unknown. After a unit change nothing is given back (Phase 14 rule).
- **Unknown cost is null, never zero.** An entry without a price and stock found by a count are unknown. Zero is stored only when it is sent explicitly as a cost.
- **Opening lots.** The migration gives each product with stock one `legacy` lot, dated from its last count (without one: its oldest movement; without any movement: the day its stock settings were created, and `movement_id` is null). Its cost is the purchase price recorded in the settings if that price is above zero and the history proves that the unit never changed; a missing price, a price of zero, a changed unit or an incomplete history gives an unknown cost and never stops the migration. Later, a price typed with the very first count is used in the same way. Changing the price in the settings changes no lot, and past sales get no cost.
- **Proof that the unit never changed.** The app writes one `initial` movement at the first count and another at each unit change, so for data written by the app "exactly one" is enough. It proves nothing if the database was edited by hand, so the rule also requires that count to be the first movement, every movement in today's unit and an unbroken history up to today's quantity; otherwise the report says "Historique insuffisant — à vérifier" (or "Unité changée" when a movement in another unit exists). The rule is the same text in the migration and in the report, between the `opening-lot-rule` marks: change both together, `npm run test:db` refuses any difference.
- **Unknown costs in reports:** sales whose cost is not `complete` stay in the sales statistics and are left out of profit, with a warning. They are never recalculated.
- **Completing or correcting a cost** (`set_lot_cost`, button in the product's stock sheet and in the purchase): what remains of the lot moves to a new lot with the right cost and the same place in the FIFO order, through a movement of quantity zero. The old lot, its allocations and past sale costs never change; a past sale cancelled later goes back to the old lot. Needs a connection; refused (`stock_conflict`) if the remaining quantity changed meanwhile. **Reports that count purchases or entries must skip lots with a `replaces_lot_id`.**

**Server functions, new optional fields:** `record_stock_movement` (entries only): `unit_cost_millimes` or `total_cost_millimes`, `purchase_date`, `reference`. `configure_stock` (first count or new unit): `unit_cost_millimes` or `total_cost_millimes`. New function `set_lot_cost`: `id`, `lot_id`, `remaining_milli` (what the owner saw), `unit_cost_millimes` or `total_cost_millimes`.

**Offline.** The phone never computes a cost: it sends operations in order and the server applies FIFO. Local database version 4 adds the cost, date and reference of an entry to `local_stock_movements`; `MovementValues.purchase` carries them. Cancellations still need a connection. **Apply the migration before releasing an app that sends costs:** the Phase 14 function would ignore them silently.

**How to test.** `npm run test:db` (`lots_test.sql`, and the migration on existing Phase 14 data: `lots_upgrade_before.sql` / `lots_upgrade_after.sql`, which also compare the read-only report with the lots really created; `preview_history_before.sql` / `preview_history_after.sql`: the report and the migration on incomplete histories), `npm run test:db:pg` (same, plus simultaneous requests on a real PostgreSQL), `npx jest src/lib/offline`.

### Purchases, stock reports and profitability (Phases 15.2 to 15.7)
**Database** (migrations `20261223120000_purchases_losses.sql` and `20261223130000_profit_reports.sql`; no existing row is changed).
- **A purchase is a stock entry and its lot**, not a second table that could disagree with the stock. `stock_movements` gains `supplier` and `purchase_id` (the purchase that a cancellation refers to), and two types: `loss` and `purchase_cancel`.
- `cancel_purchase` takes back what remains of a purchase from its own lots. What was sold or lost keeps its lot and its cost. Nothing is deleted. If a sale cancelled later gives stock back to that purchase, it can be cancelled again.
- `replace_purchase` corrects a purchase nobody has used: cancelled and entered again in one transaction. Once it is partly used, only the price of what remains can be corrected (`set_lot_cost`).
- Read-only reports (security invoker, RLS, owner filter): `stock_report`, `purchases_report`, `movements_report`, `profit_report`.

**Screens.** `src/app/achats.tsx`, `mouvements.tsx`, `rentabilite.tsx`, the Stock tab and the section "Coûts, bénéfice et stock" of Statistiques. Achats, Historique and Rentabilité open from the Stock tab. Vente shows only name, selling price, quantity and total: no stock, purchase price or profit; the refusal "Stock insuffisant" stays.

**Calculation rules.**
- Only validated sales count. Revenue includes every sale, whatever its cost.
- **Gross profit = revenue of the lines whose cost is completely known − FIFO cost of these same lines.** Margin = that profit ÷ that revenue. A line partly or fully of unknown cost is left out as a whole, its revenue is shown as "sans coût connu", and the profit is labelled "partiel". Without any known cost the profit is "Non calculable", never the revenue minus zero.
- Purchases, cost of sales, losses and stock value are four different figures. A purchase becomes a cost only when the goods leave the stock, so purchases are never added to the cost of sales.
- Losses, other exits and missing stock found by a count are shown at their FIFO cost, separately; they are **not** deducted from gross profit.
- Stock value = remaining cost of the lots whose cost is known, products whose tracking is stopped included. With unknown costs it is marked incomplete.
- A purchase counts on its purchase date (or the day it was entered), at its corrected cost, without its cancelled part. For every product: purchases + counted stock = sold + lost + missing + remaining.
- Net profit is not available: operating expenses, rent and other charges have no entry form.
- Periods use `Africa/Tunis` days; the monthly chart shows the twelve months that end with the period.

**Forms.** A purchase needs a price above zero, per unit or in total, or the explicit choice "Prix inconnu". Quantity above zero, no future date. A loss needs a reason. The purchase price in the stock settings is asked only when stock is counted (first count, change of unit).

**Offline.** Purchases, losses, exits and corrections are saved on the device and sent in order, once. Reports, settings, price correction and cancellation need a connection. Local database version 5 adds the supplier and the loss flag; waiting operations are kept.

**How to use it.** Stock → touch a product → activate, count, type its purchase price. Then *Nouvel achat* for each delivery, *Déclarer une perte* for breakage, *Corriger après comptage* for an inventory. *Compléter le coût d'achat* gives a price to what remains without one: past sales stay unknown.

**How to test.** `npm run test:db` (`purchases_test.sql`, and `purchases_upgrade_before.sql` / `purchases_upgrade_after.sql`: the two migrations on existing data), `npm run test:db:pg` (same, plus simultaneous requests), `npx jest src/lib/stock src/lib/profit src/lib/offline`.

### Main dependencies (installed)
`expo ~58.1.4`, `expo-router ~58.1.1`, `react-native 0.88.2`, `react 19.3.0`, `@expo/vector-icons ^15.0.2`, `react-native-safe-area-context`, `react-native-screens`, `react-native-gesture-handler`, `react-native-reanimated`, `expo-crypto ~58.0.9` (device-generated sale UUIDs, Phase 6), `expo-print ~58.0.9`, `expo-sharing ~58.0.24` (config plugin added to `app.json`) and `expo-file-system ~58.0.17` (closing PDF, Phase 8), `expo-sqlite ~58.0.19` (local database, also used by the Supabase session storage) `expo-network ~58.0.6` (connection state, Phase 10) and `expo-notifications ~58.1.12` (local notifications, config plugin in `app.json`, Phase 11). Dev: `typescript ~6.0.3`, `jest ^30`, `jest-expo ~58.0.17`, `eslint ^9`, `eslint-config-expo ~58.0.4`.

---

## D. Project Structure

**Current real structure (2026-12-22, Phase 15):**

```
gestion-cafe/
├── README.md               Project memory (this file)
├── AGENTS.md               Expo guidance for AI coding agents (from the Expo template)
├── app.json                Expo config: CaféManager, bundle id tn.cafemanager.app
├── metro.config.js         wasm assets + COOP/COEP headers for expo-sqlite on the web (Phase 10)
├── package.json            Scripts: start, android, ios, web, typecheck, lint, test, check, test:db, test:db:pg
├── tsconfig.json           Strict TypeScript, "@/*" -> src/*
├── eslint.config.js        eslint-config-expo flat config
├── .env.example            Public Supabase variables template (no secrets)
├── .gitattributes          Keeps shell scripts with LF line endings
├── assets/images/          Icon, adaptive icon, splash, favicon (Expo placeholders for now)
├── docs/architecture.md    Architecture and decisions
├── scripts/test-db-lite.mjs  Runs the migrations + SQL tests in PGlite (no server needed): npm run test:db
├── scripts/test-db.sh      Same on a real local PostgreSQL: npm run test:db:pg
├── supabase/
│   ├── migrations/         SQL schema, RLS and functions
│   ├── reports/            Read-only queries for the SQL Editor: opening_lots_preview.sql
│   └── tests/              Local auth stub (mimics Supabase default grants), schema_test.sql, auth_test.sql, catalog_test.sql, sales_test.sql, stats_test.sql, closing_test.sql, history_test.sql, offline_sync_test.sql, stock_test.sql, lots_test.sql, lots_upgrade_before.sql, lots_upgrade_after.sql, preview_history_before.sql, preview_history_after.sql, purchases_test.sql, purchases_upgrade_before.sql, purchases_upgrade_after.sql
└── src/
    ├── app/                Expo Router screens
    │   ├── _layout.tsx     Root stack, AuthProvider, protected routes
    │   ├── login.tsx       Owner login
    │   ├── (tabs)/         _layout, index (Accueil, Phase 7), vente (Phase 6), statistiques (Phase 7), historique (Phases 6, 9), stock (Phase 14), parametres
    │   ├── produits.tsx    Products and categories (Phase 5)
    │   ├── cloture.tsx     Daily closing (Phase 8)
    │   ├── clotures/       index (closing history), [date] (one closing) (Phase 8)
    │   ├── achats.tsx      Purchases (Phase 15.3)
    │   ├── mouvements.tsx  Stock movement history with costs, filters and search (Phases 14, 15.5)
    │   ├── rentabilite.tsx Profitability (Phase 15.7)
    │   └── synchronisation.tsx  Sync status, queue, "Synchroniser maintenant" (Phase 10)
    ├── components/ui/      Design-system components (+ TextField, Chip, FormSheet, Notice, Badge, DetailRow, Section)
    ├── components/catalog/ ProductForm, CategoryForm, DeleteButton, FormError
    ├── components/sales/   ProductTile, QuantityStepper, CartSheet, SaleDetailSheet, HistoryFilterSheet, HistorySummaryCard
    ├── components/stats/   BarChart, KpiGrid, ChangeBadge, PeriodSelector, PeriodFilter, RangeSheet, ProductPerformance, CategoryPerformance, ShareRow
    ├── components/closing/ ClosingSummaryView, ClosingDetails, ConfirmCloseSheet, DayNavigator, CafeNameCard
    ├── components/offline/ SyncStatusBar (+ PendingSalesNote), LocalSaleList, LocalSaleSheet
    ├── components/stock/  StockBadge, StockAlertCard, MovementList, MovementForm, StockSettingsForm, StockSheet (Phase 14), JournalList, LotCosts, PurchaseForm, PurchaseSheet, PurchaseDetailSheet, PurchaseBadge (Phase 15)
    ├── components/profit/ ProfitHero, ProfitRowList, CostShares, ProfitSection (Phase 15)
    ├── components/notifications/ NotificationSettingsCard (Phase 11)
    ├── lib/                money.ts, dates.ts, errors.ts, supabase.ts, supabase-config.ts (+ tests)
    │   ├── auth/           AuthProvider.tsx, messages.ts (+ test)
    │   ├── catalog/        validation.ts, api.ts, useCatalog.ts (+ tests)
    │   ├── sales/          cart.ts, messages.ts, filters.ts, api.ts, useSales.ts (+ tests)
    │   ├── stats/          periods.ts, report.ts, api.ts, messages.ts, useStatsReport.ts, useFocusRefresh.ts (+ tests)
    │   ├── closing/        closing.ts, unsent.ts, api.ts, pdf.ts, share.ts, messages.ts, useKeyedData.ts, useClosings.ts (+ tests)
    │   ├── stock/          quantity, stock, validation, messages, api (Phase 14), reports, table, outcome, useStockBlocked (Phase 15) (+ tests)
    │   ├── profit/         report, api, messages (+ tests) (Phase 15)
    │   ├── offline/        sqlDb, schema, store, stockStore, classify, sync, status, text, catalogSource, expoDb, testDb, OfflineProvider, useSaleCatalog (+ tests)
    │   └── notifications/  prefs, rules, controller, platform, expoPlatform, NotificationsProvider (+ tests)
    └── types/models.ts     Row types of the database tables
    └── theme/              colors.ts, spacing.ts, typography.ts
```

The specification PDF is not committed in the repository.

---

## E. Development Progress

Legend: `[x]` implemented **and verified** · `[ ]` not done. Phases follow the owner's 11-phase plan (2026-12-11). On 2026-12-11 the owner made daily closing and PDF reports Phase 8 and the sales history filters Phase 9.

- [x] **Phase 0** — Specification analysed, README memory file, architecture ([docs/architecture.md](docs/architecture.md))
- [x] **Phase 1** — Project initialisation and architecture: Expo SDK 58 + TypeScript, ESLint, Jest, `.gitignore` with `.env`, money and date helpers with tests
- [x] **Phase 2** — Navigation and design system: 5 tabs + 2 stack screens, palette, typography, base components, empty/loading/error states
- [x] **Phase 3** — Supabase configuration and database: schema, constraints, RLS, sale/cancel/closing/stats functions, client. Verified on local PostgreSQL 16 / PGlite (38 SQL checks) and **applied to the real Supabase project on 2026-12-11**.
- [x] **Phase 4** — Authentication (login, persistent session, logout, protected screens). Verified on the real Supabase project `cafemanager` (2026-12-11): wrong password refused, owner sign-in, session kept after a full page reload, owner sees only own data, sign-out, protected URLs redirect to login. Tested on the web build; not yet on a physical phone.
- [x] **Phase 5** — Products and categories. Verified on the real Supabase project with the owner account (2026-12-11): category created, renamed, reordered, deleted when empty and refused when it has a product; product created (price typed `1,5` stored as 1500 millimes), edited (2.250 DT), deactivated, kept after a full page reload, deleted; duplicate name and invalid price refused; search and filters. Test data removed afterwards. Tested on the web build; not yet on a physical phone.
- [x] **Phase 6** — Sales management. Verified on the real Supabase project with the owner account (2026-12-11), with temporary "TEST P6" products: sale of several products with typed and +/- quantities and a removed line; confirmation step; triple-click on "Confirmer" recorded **one** sale; success message and reset; history with date, time, total and details; product renamed and repriced afterwards while the recorded sale kept its name and price; cancellation with a reason kept in history and excluded from revenue and from `daily_summary` / `product_stats`; lost network answer simulated, retry reused the same sale id and created no duplicate. Test data removed afterwards. Tested on the web build; not yet on a physical phone.
- [x] **Phase 7** — Dashboard and statistics. Verified on the real Supabase project with the owner account (2026-12-11), with temporary "TEST P7" products and 8 sales over 4 dates (one cancelled): every figure on Accueil and Statistiques matched the expected values computed by hand (today 11.750 DT, 2 sales, average 5.875 DT, +56,7 % vs yesterday; week 19.250 DT vs 10.000 DT; month 29.250 DT vs 15.000 DT for 1–11 Nov; 1 Nov–11 Dec 44.250 DT with weekly chart); the cancelled sale was excluded everywhere; a product without sales was listed at zero; a sale recorded in Vente appeared on Accueil when coming back; future end date refused; network failure showed the error state and "Réessayer" recovered; the anon key alone was refused (401, permission denied). Checked at phone size (375 px) and desktop width. Test data removed afterwards. Not yet tested on a physical phone.
- [x] **Phase 8** — Daily closing and PDF reports. Verified on the real Supabase project with the owner account (2026-12-11), with temporary "TEST P8" products, 7 sales and a "TEST P8" café name: 10 Dec reviewed in the app (11.500 DT, 3 sales, 1 cancelled not counted, 6 items, average 3.833 DT, sales at 00:30 and 23:30 Tunis included, the 00:30 sale of 11 Dec not) and closed; the stored closing matched, integrity check passed. A second closing (409, `23505`), a future date, a new sale and a cancellation on the closed day, and any update / delete / insert of a closing by the owner were refused. A sale recorded while the confirmation sheet was open made the closing refuse ("les ventes ont changé"), refresh the figures (4.300 DT, 3 sales) and close only after a new review. A product renamed after the closing kept its old name in the closing. History listed both closings; each opened read-only. The PDF of today's closing was generated from the real data (café name, date, times, DT amounts, product and category tables). A forced change made in a rolled-back SQL transaction was detected by `closure_intact`. Network failure showed the error state and "Réessayer" recovered; the anon key alone was refused (401). A sale on the closed day from the Vente screen showed "La journée du 2026-12-11 est déjà clôturée". Test data and test café name removed afterwards. Not yet tested on a physical phone (native share sheet untested).
- [x] **Phase 9** — Advanced sales history and filters. Verified on the real Supabase project with the owner account (2026-12-11), with temporary "TEST P9" products (one renamed, repriced and deactivated after its sales) and 7 sales from 30 Nov to 11 Dec, one cancelled, 30 Nov closed. 16 filter combinations through the API matched figures worked out by hand (e.g. all: 6 completed, 1 cancelled, 23.000 DT, 12 items, average 3.833 DT; week 07–11/12: 4 / 1 / 18.500 DT / 9 / 4.625 DT; week + completed + Express: only n° 7, 3.750 DT; the deactivated product: n° 6 and n° 2, its 4 units at the historical 2.000 DT = 8.000 DT). Tunis boundaries: the sale at 00:30 on Monday 7 Dec is in that week, the one at 23:30 on Sunday 6 Dec is not, and a custom range ending on 6 Dec includes it. In the app at 375 px: every preset, custom dates (start after end, future end and 31/11 refused), status, product, sale number search (n° 5 found, n° 99 "Aucune vente n° 99", letters refused, no request while typing), combined filters with removable chips, "Réinitialiser les filtres" back to all 7 sales, sale details (Tunis time, historical lines, cancellation reason), closed-day sale without the cancel button (and `cancel_sale` refused by the server, P0001), error state and "Réessayer" after a simulated network failure. Isolation: the anon key alone is refused (401) for the three functions; a different signed-in owner (simulated in a rolled-back SQL transaction) sees 0 sales, 0 products and a zero summary. Accueil, Clôture and Historique des clôtures still showed the same data. Test data removed afterwards. The 20 000-sale performance test ran in PGlite only, not on the real project.
- [x] **Phase 10** — Offline mode and synchronisation. Verified on the real Supabase project with the owner account (2026-12-12, just after midnight Tunis time), web build at 375 px, with temporary "TEST P10" products: an online sale (5.250 DT) went through the local queue and was confirmed as n° 1; with the connection cut (browser offline + Supabase requests failing) Vente showed "Hors ligne" and the products from the device copy, and two sales showed "Vente enregistrée sur cet appareil — En attente de synchronisation." (6.750 DT and 1.500 DT), listed in Historique under "Sur cet appareil — non synchronisées" and not counted; after a full page reload (restart) both were still pending and synchronised automatically in order as n° 2 and n° 3 with their original ids, times, names, prices and totals (server total = local total). Sending one of them twice more gave back n° 2 and the count stayed 3. A third offline sale (3.750 DT) waited while the day was closed on the server; on reconnection it became "Action requise" with "La journée du 12/12/2026 est déjà clôturée…", kept unchanged on the device, not resent by "Synchroniser maintenant", not counted (Accueil 13.500 DT, 3 sales, 7 items, note "1 vente … n'est pas comptée"). An online sale on the closed day was also refused and kept as "Action requise". Historique showed no duplicate and the Phase 9 search still worked; the anon key alone was refused (401) for `sales` and `record_sale`. Test data removed afterwards (server and the browser's local database). Not tested on a physical phone.
- [x] **Phase 11** — Notifications and smart reminders (owner's Phase 11 brief, 2026-12-12; the earlier plan listed final validation here). Verified by 34 unit tests (permission granted / denied / blocked / unavailable, master and individual switches, sync success once and never replayed, quiet for immediate sales, Action requise once with counts, pending reminder planned / cancelled / not repeated / not during a sync, closing reminder at Tunis time incl. the midnight boundary, closed day, disabled, time change, idempotent scheduling, cancel on sign-out, tap routes incl. invalid data, foreground filtering, offline planning, preferences restored after restart). Web build: Paramètres shows the notification card as unavailable in the browser and no permission is asked at start-up; the other screens still load. Android JS bundle export and expo-doctor (20/20) pass. **Not yet tested on a physical phone** (no device was connected): permission prompt, display, taps and background delivery are untested.
- [x] **Phase 12** — Final QA, optimisation and release preparation (owner's brief, 2026-12-12). Security audit (RLS on all 6 tables, writes only through security-definer functions with a fixed `search_path`, no dynamic SQL, `anon` refused everywhere, no secret in the code or the git history, no token in the offline database). Fixes: raw server / SQL texts and ISO dates no longer reach the screen (server messages get French dates; unknown errors get a French sentence); the sale details sheet (`FormSheet`) now covers the whole screen with its own safe areas, starts below the status bar on short screens, scrolls and follows the keyboard on Android too; dead Phase 6 checkout helpers removed; Expo packages aligned with the latest SDK 58 patches (`expo-doctor` 20/20). Added `eas.json` (preview APK / production AAB, EAS environments, remote build numbers), the version at the bottom of Paramètres, and the Developer guide at the top of this file. Live regression on the real project with temporary "TEST P12" data: 28/28 server checks (statistics, comparisons, product and category figures, filters and search, closing, duplicate closing, changed figures, future closing, sale and cancellation on a closed day, closing frozen and fingerprint intact, historical names and prices, price and quantity limits, one sale for three submissions, anon refused, invalid login refused), plus in the app at 320×480: offline sale then automatic sync, sale sheet, no raw dates or horizontal overflow on the main screens. Test data removed afterwards (server and the browser's local database; the account is back to 0 sales, 0 products, 0 closings and the 6 categories). The Vente message for a closed day was checked by unit tests in this phase, not live (the app's browser session had expired; the Phase 10 live test already showed "12/12/2026" on that path). **Not tested on a physical phone; no signed APK/AAB/IPA built (needs the owner's Expo account).**
- [x] **Phase 13** — Branding and Android release preparation (owner's brief, 2026-12-12). Owner's logo traced as a vector (94–95 % pixel overlap) and rendered into the icon, adaptive icon (foreground / background), themed monochrome icon, splash (`#003F2E`), notification icon and favicon; Expo's placeholder iOS icon removed. Session tokens moved to expo-secure-store (chunked, with a one-time move of the old session; 9 unit tests). Android permissions trimmed (`SYSTEM_ALERT_WINDOW` and storage removed), secure storage excluded from backups, no Face ID text. `eas.json` validated (preview APK, production AAB). Final Android manifest checked with `expo config --type introspect`. **Not tested on a physical phone; secure storage cannot run in the web build, so session restore on Android is covered by unit tests only. No APK built: EAS is not logged in on the PC.**
- [x] **Phase 14** — Inventory management (owner's brief, 2026-12-21): see "Inventory management" in section C. Verified by 91 new SQL checks and 54 more unit tests, by a concurrency check on PostgreSQL 16 (20 identical requests → one sale and one deduction; 20 simultaneous sales of 3 with 28 left → 9 accepted, 11 refused, 1 left; 10 simultaneous cancellations → restored once), and in the web build at 390 px against a local PostgreSQL with these migrations: activation, entry, coffee in kg, sale, insufficient stock, sale and entry without the server, restart, synchronisation in order without duplicates, a sale and a correction refused after another device changed the stock, resend, cancellation, closing. **Not tested on a physical phone. Migration applied to the live Supabase project on 2026-12-22.**
- [x] **Phase 15.1** — Purchase lots and FIFO costs, database and offline base (owner's brief, 2026-12-22): see "Purchase lots and FIFO costs" in section C. Opening lots use the recorded purchase price when it is reliable (owner's decision, 2026-12-22). Verified by 139 new SQL checks, 6 simultaneous-request checks on PostgreSQL 16 and 4 more unit tests. **Migration applied to the live project on 2026-12-22 by the owner, verification `COMPLET` (194 objects).**
- [x] **Phase 15.2** — Stock and profitability calculations (SQL reports)
- [x] **Phase 15.3** — Purchases: form, history, detail, correction, cancellation, online and offline
- [x] **Phase 15.4** — Stock table, losses, adjustments, alerts; Vente without the stock line
- [x] **Phase 15.5** — Movement history: filters, search, costs, detail
- [x] **Phase 15.6** — Statistics: costs, profit, stock value and charts
- [x] **Phase 15.7** — Profitability screen

Phases 15.2 to 15.7 follow the owner's brief of 2026-12-22 (evening), which replaced the earlier split. See "Purchases, stock reports and profitability" in section C. **Code complete and tested; migrations 10 and 11 applied to the live project and verified on 2026-12-23; the new screens not yet opened with the live data; nothing tested on a physical phone.**

Every screen shows real data from Supabase; no fake or hard-coded figures.

---

## F. Current Development Status

| Item | Status |
|---|---|
| **Current phase** | Phase 15 complete in the code (15.1 to 15.7). Phase 15.1 is merged and live; 15.2 to 15.7 are in a pull request (branch `claude/phase-15-achats-stock-rentabilite`), not merged; their two migrations are applied to the live project and verified (2026-12-23) |
| **Last completed task** | Migrations 10 and 11 applied to the live project and verified (2026-12-23) |
| **Current task** | None in progress |
| **Current blockers** | Owner's approval for the merge of the Phase 15 pull request; EAS login and physical-device testing (owner) |
| **Known bugs** | None known |
| **Latest successful tests** | 2026-12-22 (Phases 15.2 to 15.7), on the owner's PC (Windows): typecheck 0 errors, lint 0 problems, `npm test` 28 suites / 359 tests passed, `npm run test:db` 598/598 SQL checks (PGlite), expo-doctor 20/20. In the cloud environment: `npm run test:db:pg` 606/606 on PostgreSQL 16, simultaneous requests included |
| **Latest build status** | 2026-12-22 (Phases 15.2 to 15.7), on the owner's PC: `npx expo export` succeeded for **web**, **android** and **ios**. No signed native binary yet: EAS builds need the owner's Expo account. Not yet run on a physical device |
| **Last Git commit** | On `main`: `3ba389a` (merge of pull request 3, Phase 15.1). Phases 15.2 to 15.7: branch `claude/phase-15-achats-stock-rentabilite` (pull request 4) |

---

## G. Development History / CHANGELOG

Chronological, newest last. Never delete earlier entries.

### 2026-12-11 — Session 1: project inspection and memory file
- **Features implemented:** none (documentation only, as requested).
- **Inspection:** GitHub repository `gestion-cafe` had no commits, branches, files, issues or PRs. Specification PDF (7 pages, French) read in full. The local folder `C:\Users\MSI\Desktop\gestion-cafe` on the owner's PC was inspected read-only and is empty.
- **Files created:** `README.md`.
- **Files modified:** none.
- **Files deleted:** none.
- **Bugs fixed:** none.
- **Tests performed:** none (no code).
- **Test results:** n/a.
- **Remaining work:** everything from Phase 0.1 onwards.

### 2026-12-11 — Session 2: Phases 1 and 2
- **Features implemented:** Expo SDK 58 + TypeScript project; Expo Router navigation (tabs Accueil, Vente, Stats, Historique, Paramètres; stack Produits, Clôture); design system with the mandatory palette; integer-millimes money helpers; Africa/Tunis business-date helpers.
- **Decisions:** StyleSheet theme instead of NativeWind; JS tabs; percentages as integer basis points (see section I).
- **Files created:** `app.json`, `package.json`, `package-lock.json`, `tsconfig.json`, `eslint.config.js`, `.gitignore`, `.env.example`, `AGENTS.md`, `assets/images/*`, `docs/architecture.md`, `src/app/**`, `src/components/ui/*`, `src/lib/{money,dates}.ts` and tests, `src/theme/*`.
- **Files modified:** `README.md`.
- **Files deleted:** Expo template demo files (never committed).
- **Tests performed:** `npm test` → 27/27 passed (includes the 3 coffees / 2 drinks / 8.500 DT acceptance criteria and the Tunis midnight boundary); `tsc --noEmit` → OK; `expo lint` → OK; `expo export` android/ios/web → OK; Playwright web screenshots of Accueil, Vente, Paramètres → render correctly, no errors.
- **Problems met:** first GitHub push refused with 403 (Claude GitHub App not installed on the repo); `expo install` cannot reach api.expo.dev from the build environment, so versions were taken from Expo's bundled `bundledNativeModules.json` (`EXPO_OFFLINE=1`). Tab label "Statistiques" was cut off on small screens; tab label shortened to "Stats".
- **Remaining work:** Phases 3 to 11.

### 2026-12-11 — Session 2 (continued): Phase 3
- **Features implemented:** Supabase migration (tables, constraints, indexes, RLS, default categories trigger, `record_sale`, `cancel_sale`, `close_day`, `product_stats`, `daily_summary`); Supabase client with persisted session; public-key config check; table row types; server status card in Paramètres.
- **Files created:** `supabase/migrations/20261211120000_initial_schema.sql`, `supabase/tests/00_local_auth_stub.sql`, `supabase/tests/schema_test.sql`, `scripts/test-db.sh`, `src/lib/supabase.ts`, `src/lib/supabase-config.ts` (+ test), `src/types/models.ts`.
- **Files modified:** `package.json` (`@supabase/supabase-js`, `expo-sqlite`, `test:db` script), `app.json` (expo-sqlite plugin), `src/app/(tabs)/parametres.tsx`, `README.md`.
- **Tests performed:** `npm run test:db` → 38/38 checks passed (acceptance criteria 4.500 / 4.000 / 8.500 DT, price change keeps history, zero-sale products, cancellation excluded but visible, idempotent retry, Tunis business date, one closing per day, owner isolation, anon denied); `npm test` → 30/30; `tsc` OK; `expo lint` OK; `expo export` android/ios/web OK; web screenshot of Paramètres OK.
- **Remaining work:** Phases 4 to 11. Applying the migration to the owner's real Supabase project.

### 2026-12-11 — Session 3: local folder becomes the single source of truth
- **What was done:** the 3 commits made in the cloud copy (`cf84ec9`, `d92cbf9`, `ac0fea1`) were restored from a git bundle into the owner's local folder `C:\Users\MSI\Desktop\gestion-cafe`, which held only the bundle file (no earlier local git repo, nothing to merge). The bundle was verified (`git bundle verify`: complete history, `main` = `ac0fea1`). `origin` set to `https://github.com/yessinebenabdallah04-netizen/gestion-cafe.git` and `main` pushed from the PC; `git ls-remote origin main` equals local `main`, and the GitHub API lists the 3 commits and all top-level files. **From now on all development happens in this local folder; the cloud copy is no longer used.**
- **Files created:** none in the repo (the bundle file stays in the folder, excluded locally via `.git/info/exclude`).
- **Files modified:** `README.md`.
- **Files deleted:** none.
- **Tests performed on the PC:** `npm install` OK (1348 packages; 22 moderate `npm audit` advisories in transitive deps, not addressed); `npm run typecheck` OK; `npm run lint` OK; `npm test` → 3 suites, 30/30 passed; `npx expo export --platform web` OK. `npm run test:db` not run: no PostgreSQL (`psql`/`createdb`) on the PC.
- **Errors fixed:** none needed.
- **Notes:** npm 12 rewrites `package-lock.json` on install (drops 56 lines of optional peer entries); that change was reverted and the committed lockfile kept.
- **Remaining work:** Phases 4 to 11.

### 2026-12-11 — Session 4: Phase 4 authentication (code) and Supabase preparation
- **Features implemented:** AuthProvider (session restore, onAuthStateChange, foreground token refresh, signIn, signOut), protected routes with `Stack.Protected`, login screen, logout in Paramètres, French auth error messages, stricter public-config validation with French explanations.
- **Database:** new migration `20261211130000_auth_hardening.sql` (no TRUNCATE/REFERENCES/TRIGGER for clients; profile updates limited to display fields). The local auth stub now applies Supabase's default grants so tests catch missing revokes (without the new migration the auth tests fail). New `supabase/tests/auth_test.sql` (21 checks: own profile/categories only, cannot change profile id or timestamps, cannot truncate, other owner cannot read or modify, no session sees nothing, anon refused everywhere).
- **Tooling:** `npm run test:db` now uses PGlite (`@electric-sql/pglite`, dev dependency) so SQL tests run on Windows without PostgreSQL; the psql version is `npm run test:db:pg`. `.gitattributes` keeps `*.sh` in LF.
- **Files created:** `src/lib/auth/AuthProvider.tsx`, `src/lib/auth/messages.ts`, `src/lib/auth/messages.test.ts`, `src/app/login.tsx`, `supabase/migrations/20261211130000_auth_hardening.sql`, `supabase/tests/auth_test.sql`, `scripts/test-db-lite.mjs`, `.gitattributes`.
- **Files modified:** `src/app/_layout.tsx`, `src/app/(tabs)/parametres.tsx`, `src/lib/supabase.ts`, `src/lib/supabase-config.ts` (+ test), `supabase/tests/00_local_auth_stub.sql`, `scripts/test-db.sh`, `.env.example`, `package.json`, `package-lock.json`, `README.md`.
- **Files deleted:** none.
- **Bugs fixed:** TypeScript ref type for the password field (`TextInputInstance` in RN 0.88).
- **Tests performed:** `npm run typecheck` OK; `npm run lint` OK; `npm test` → 4 suites, 46/46; `npm run test:db` → 59/59 (38 schema + 21 auth); `npx expo export --platform web` OK; browser check of the web build (unconfigured message; protected URLs redirect to `/login`; empty-form errors; network-error message with an unreachable `.invalid` URL).
- **Not tested yet:** a real sign-in, session kept after restart, sign-out, and RLS on the real Supabase project — no project exists yet.
- **Remaining work:** owner creates the Supabase project; then real-flow verification, then Phases 5 to 11.

### 2026-12-11 — Session 5: real Supabase project and Phase 4 verification
- **Supabase (done in the dashboard from the owner's PC, owner signed in):** project `cafemanager` created (Free plan, Frankfurt, no cost shown); both migrations applied in order; public sign-ups disabled; owner account created by the owner (they typed the email and password themselves; auto-confirm on).
- **Local:** `.env` created from `.env.example` with the Project URL and publishable key (did not exist before; git-ignored; not committed).
- **Verified on the real project:** schema objects and privileges (see section C); anonymous REST calls refused (products, profiles: permission denied; `record_sale`: permission denied; signup: `signup_disabled`); owner has 1 profile and 6 categories.
- **Authentication flow tested in the web app (`npx expo start --web`, real Supabase):** protected URL without session → `/login`; wrong credentials → "E-mail ou mot de passe incorrect."; owner sign-in (typed by the owner) → Accueil; full page reload → still signed in; Paramètres shows "Connecté en tant que …" and "Supabase configuré"; as the owner the API returns only own rows (6 categories, 1 profile, 0 rows of other owners) and changing `profiles.created_at` is refused (403); `/login` while signed in → redirected to the app; sign-out (two-step) → `/login`, stored session removed; `/vente` after sign-out → `/login`.
- **Files modified:** `README.md` only. No code change was needed.
- **Not tested yet:** the same flow on a physical Android/iOS device (Expo Go).
- **Remaining work:** Phases 5 to 11.

### 2026-12-11 — Session 6: Phase 5 products and categories
- **Produits screen** (`src/app/produits.tsx`), two tabs:
  - *Produits:* search (accent- and case-insensitive), category filter chips, "Afficher les produits désactivés" switch, list with category, price and "Désactivé" badge; add / edit (name, price in DT, category, "Disponible à la vente") / delete in a bottom sheet.
  - *Catégories:* list with product counts, add / rename / delete, move up / down to change the order.
  - Loading, error-with-retry and empty states; two-step delete confirmation; French messages for every database refusal (duplicate, sold product, non-empty category, permission, network).
- **Prices:** typed in DT (`1.500`, `1,5`, `12 DT`), at most 3 decimals, between 0.001 and 10 000 DT, converted to integer millimes from the string (never through a float).
- **Database:** new migration `20261211140000_catalog_rules.sql` (price cap). Applied to the real project in the SQL Editor (SQL checked against the file by SHA-256), constraint verified. New SQL test file `supabase/tests/catalog_test.sql` (18 checks, run by both test scripts).
- **Tests:** `src/lib/catalog/validation.test.ts` and `api.test.ts` (30 new unit tests: price parsing, validation, duplicates, filters, sorting, error mapping; the API sends integer millimes and never `owner_id`).
- **Live test with the owner account (web, real Supabase):** see section E. One fix after the live test: a field's error message now disappears as soon as the field is edited. The test data was removed and the category order restored afterwards (6 categories, 0 products, as before).
- **Checks:** typecheck 0 errors, lint 0 problems, 76/76 unit tests, 77/77 SQL checks.
- **Not tested yet:** on a physical Android/iOS device. Product images are not part of this phase (`image_url` stays empty).
- **Remaining work:** Phases 6 to 11.

### 2026-12-11 — Session 7: Phase 6 sales management
- **Vente tab:** grid of active products (category chips, 2–4 columns depending on the screen width); one tap adds one unit, a badge shows the quantity in the sale; bottom bar with item count and total; sale sheet with unit price, − / typed / + quantity (1 to 999), line subtotal, remove, total, "Vider la vente" (confirmed); **confirmation step** listing the lines, date and total before anything is recorded; "Vente n° X enregistrée · total" message and reset after success. The sale follows the latest catalog (current names and prices; a product deleted or deactivated meanwhile is removed with a message).
- **Historique tab:** sales newest first, grouped by day with the day's revenue (validated sales only) and the number of cancelled sales; each row shows time, number, item count, total, "Annulée" badge; detail sheet with the stored name and price snapshots, subtotals and total; "Annuler la vente" with an optional reason (≤ 200 characters) and a confirmation. Pages of 50, "Afficher plus de ventes", "Actualiser", refreshed when the tab comes back into view.
- **No duplicate sales:** the sale id is a UUID generated on the device (`expo-crypto`) and is the idempotency key of `record_sale`; the confirm button is disabled while recording and a second tap is ignored; after a network failure the retry reuses the same id; if the sale was changed after such a failure, the earlier attempt is looked up first (see section I).
- **Database:** migration `20261211150000_sales_rules.sql` (see section C), applied to the real project in the SQL Editor (content checked against the file by SHA-256), then verified (new checks present, new function active, `anon` cannot execute it). New `supabase/tests/sales_test.sql` (36 checks: totals in millimes, snapshots after product edits, idempotent resubmission, every limit, no direct writes, cancellation excluded from `daily_summary` and `product_stats`, owner isolation).
- **Unit tests:** `cart.test.ts`, `checkout.test.ts` (fake server: double tap, lost answer, request never arrived, changed cart after a failure, server refusal), `messages.test.ts`, `api.test.ts` — 46 new tests.
- **Live test with the owner account** (web, real Supabase): see section E. Also checked with the owner's session: `daily_summary` = 6.750 DT with 1 cancelled sale, `product_stats` excluded the cancelled sale, a direct PATCH on `sales` was refused (403). One small fix after the test: day headers now capitalise only the first letter ("Vendredi 11 décembre 2026").
- **Cleanup:** only the "TEST P6" data was deleted (2 products, sales n° 1–3 and their lines), in one guarded SQL block that would have deleted nothing if a test sale had contained any other product. The account is back to 6 categories, 0 products, 0 sales.
- **Checks:** typecheck 0 errors, lint 0 problems, 122/122 unit tests, 113/113 SQL checks, web export OK.
- **Not done in this phase:** offline queue (sales kept on the phone without network) is Phase 10; for now a sale needs the connection and the owner retries. Not yet tested on a physical phone.
- **Remaining work:** Phases 7 to 11.

### 2026-12-11 — Session 8: Phase 7 dashboard and statistics
- **Accueil:** today's gross revenue (highlighted), number of sales, average sale, items sold and cancelled sales, each compared with yesterday (↑ / ↓ percentage, "Nouveau", "Stable" or "Aucune vente à comparer"); best sellers of the day with revenue share; revenue by hour; "Voir toutes les statistiques". Empty state with a "Nouvelle vente" button; loading and error states with "Réessayer"; refreshed when the tab comes back and by pulling down.
- **Statistiques:** Jour / Semaine / Mois / Période with ‹ › navigation (never into the future); the same KPIs compared with the previous period (same days of the previous week or month); revenue chart and number-of-sales chart (by hour for one day, by day up to 31 days, by week up to 140 days, by month beyond); tap a bar for its exact value; product performance (best seller, least seller, unsold active products, every product with quantity, revenue and share, sortable by quantity or revenue); category performance (revenue, quantity, share, all categories). Custom range sheet with shortcuts (7, 30, 90 days, 12 months) and JJ/MM/AAAA fields, validated in the app and in the database (start ≤ end, not in the future, 366 days max).
- **One request per screen and period:** `stats_report` returns everything in a single round trip and a single database snapshot. Late answers after a quick period change are ignored. No request is repeated when a tab is first opened.
- **Database:** migration `20261211160000_stats_report.sql` (see section C), applied to the real project in the SQL Editor (content checked against the file by SHA-256), then verified (3 functions present, all `security invoker`, `authenticated` can execute, `anon` cannot). New `supabase/tests/stats_test.sql` (48 checks: Tunis business dates and hours across midnight UTC, cancelled sales excluded from revenue, quantities, hours and products, previous / explicit comparison periods, zero-sale products and categories, inactive products, shares rounded half up and adding up, period limits, owner isolation, anon refused).
- **Unit tests:** `periods.test.ts`, `report.test.ts`, `api.test.ts` (one RPC, no table read, French errors) — 36 new tests.
- **Live test with the owner account:** see section E. Fixes found during the test: the highlighted revenue card stretched vertically, an empty comparison showed "— —", chart axis labels were cut and bars without a label sat lower; all fixed and re-checked at phone size.
- **Cleanup:** only the "TEST P7" data was deleted (4 products, sales n° 1–8 and their lines), with the same guarded SQL block as Phase 6. The account is back to 6 categories, 0 products, 0 sales, 0 closures.
- **Checks:** typecheck 0 errors, lint 0 problems, 158/158 unit tests, 161/161 SQL checks, web export OK.
- **Remaining work:** Phases 8 to 11.

### 2026-12-11 — Session 9: Phase 8 daily closing and PDF reports
- **Clôture:** pick the business day (today by default, ‹ › never into the future); the server-computed summary to review (gross revenue, validated sales, cancelled sales not counted, items sold, average sale, best sellers by quantity, revenue by product and by category, active products without sales); "Clôturer cette journée" opens a confirmation sheet with the key figures and what closing means (final; no sale can then be added or cancelled for that day; for today, close after the last sale). Loading, empty ("Aucune vente ce jour", closing at zero allowed), success, error and "already closed" states. A closed day shows its stored snapshot, the closing time, the integrity status and "Partager le rapport PDF".
- **Historique des clôtures:** every closing, newest first (date, revenue, sales, cancelled, closing time), paged by 30; each opens read-only with its PDF.
- **PDF:** French A4 report: café name, "Rapport de clôture journalière", business date, closing time, gross revenue (with "Ce n'est pas le bénéfice"), sales, cancelled sales, items, average sale, best sellers, product and category tables with totals and shares, unsold products, integrity line, "Rapport généré le … à …" (Tunis time). Shared with the system share sheet on Android / iOS (save to Files / Drive, send by e-mail or messaging); the browser print dialog on the web.
- **Paramètres:** "Nom du café" (printed on reports; a closing keeps the name it had when it was made), link to the history.
- **Database:** migration `20261211170000_daily_closing.sql` (see section C), applied to the real project in the SQL Editor (content checked against the file by SHA-256), then verified (new columns, both triggers, `close_day` refused to `anon`, granted to `authenticated`). New `supabase/tests/closing_test.sql` (45 checks: figures from validated sales of the Tunis day, 00:30 / 23:30 boundaries, refused when the reviewed figures changed, future date, duplicate, frozen day for new sales / cancellations / direct SQL, closings cannot be updated / deleted / inserted, snapshot unchanged after product edits, zero-sale day, other owner isolated, anon refused, forced change detected, administrator cleanup only with the explicit setting).
- **Unit tests:** `closing.test.ts`, `api.test.ts` (RPC with the reviewed figures, read back, never a direct write, French errors), `pdf.test.ts` (content, DT format, escaping, Tunis times, no "profit" wording) — 31 new tests.
- **Live test with the owner account:** see section E. Cleanup: only the "TEST P8" data was deleted (2 closings unlocked inside one transaction, 7 sales and their lines, 5 products) and the test café name was cleared. The account is back to 6 categories, 0 products, 0 sales, 0 closings, no café name.
- **Checks:** typecheck 0 errors, lint 0 problems, 189/189 unit tests, 206/206 SQL checks.
- **Remaining work:** Phases 9 to 11.

### 2026-12-11 — Session 10: Phase 9 advanced sales history and filters
- **Historique:** search by sale number (runs on the keyboard key or "Rechercher", never on each keystroke; empty = no search; letters, 0 or huge numbers get a French message and no request); "Filtres" panel with Période (Toutes les dates, Aujourd'hui, Hier, Cette semaine, Ce mois, Période personnalisée with JJ/MM/AAAA start and end, end included, no future date, start not after end, 366 days at most), Statut (Toutes les ventes, Ventes terminées, Ventes annulées) and Produit (every product found in the sales, deactivated ones marked, with the names they were sold under); active filters shown as removable chips; "Réinitialiser les filtres" clears the filters and the search. Summary of all matching sales (not only the loaded page): Chiffre d'affaires brut — ce n'est pas le bénéfice, completed sales, cancelled sales (not counted), items sold, average sale; with a product filter, that product's own quantity and revenue too. Cancelled sales stay visible in the list. Loading, empty ("Aucune vente ne correspond", "Aucune vente n° …"), error and retry states.
- **Sale details:** unchanged (number, Tunis date and time, status, historical names and unit prices, total, cancellation reason); on a closed day the cancel button is replaced by "Journée clôturée : cette vente est définitive…".
- **Database:** migration `20261211180000_sales_history.sql` (see section C), read-only, applied to the real project in the SQL Editor (content checked against the file by SHA-256) and verified (security invoker, `anon` cannot execute, `authenticated` can, RLS still on). New `supabase/tests/history_test.sql` (52 checks: each date filter, Tunis 00:30 / 23:30 boundaries, inclusive end date, status, sale number, product incl. a renamed / repriced / deactivated one at its historical price, combinations, zero results, invalid inputs refused, reads change nothing, closed day still listed and still protected, other owner and anon isolated, 20 000 sales: one page, a year summary and a number search each well under 3 s, summary equal to a direct count).
- **Unit tests:** `filters.test.ts` (presets incl. month / year / week boundaries, Tunis date, custom validation, sale-number parsing, parameters and keys, active chips, removal and reset, empty messages, summary parsing) and new cases in `api.test.ts` (RPC names and parameters, paging, no direct table read, products, closed day) — 25 new tests.
- **Live test with the owner account:** see section E. Cleanup: only the "TEST P9" data was deleted (the 30 Nov closing unlocked inside one transaction, 7 sales and their 9 lines, 3 products). The account is back to 6 categories, 0 products, 0 sales, 0 closings, no café name.
- **Checks:** typecheck 0 errors, lint 0 problems, 214/214 unit tests, 258/258 SQL checks, web export OK.
- **Remaining work:** Phases 10 and 11.

### 2026-12-12 — Session 11: Phase 10 offline mode and synchronisation
- **Offline:** local SQLite database (versioned schema, transactions), catalog copy for Vente, every sale saved on the device first and sent by a persistent, ordered, idempotent queue (same UUID on every attempt, 20 s timeout, growing retry delays, restart-safe), conflicts kept as "Action requise" and never resent automatically. Details in section C.
- **Screens:** status bar (Vente always; Accueil and Historique when something is not synchronised) opening the new Synchronisation screen (connection, state, pending / to check / recently synchronised counts, last successful sync, clock warning, "Synchroniser maintenant", the sales with read-only details); Historique lists the device's unsynchronised sales apart (no duplicate once synchronised, not counted, not filtered); Accueil and Statistiques say how many sales are not yet counted; Paramètres links to Synchronisation and warns before sign-out.
- **Removed:** `src/lib/sales/checkout.ts`, `useCheckout.ts` and `checkout.test.ts` (Phase 6 one-shot sending), replaced by the queue.
- **Dependencies:** `expo-network` (installed with `npx expo install`); `metro.config.js` and `app.json` headers for SQLite on the web.
- **Tests:** `store.test.ts` (12: schema without secrets, catalog copy and rollback, snapshots and millimes, Tunis date, invalid sales, rollback, duplicate id, persistence after reopening the file, owners, interrupted runs, pruning, device id), `sync.test.ts` (15: order, synced only after the answer, repeated runs, network cut, timeout then retry without duplicate, restart during a run, closed day, unknown product, validation, expired session, owner isolation, clock ahead, 40 sales, delays), `status.test.ts` (10: states, counts, messages, catalog source). SQL `offline_sync_test.sql` (25 checks against `record_sale`: same sale sent three times = one sale, totals and snapshots, Tunis date from `sold_at`, clock ahead, closed day, direct insert refused, deactivated / deleted product, limits, other owner, no session, statistics).
- **Database:** no migration (the existing `record_sale` already gives idempotency and every check).
- **Live test with the owner account:** see section E. Cleanup: only the "TEST P10" data (the 12/12 closing unlocked inside one transaction, 3 sales and their lines, 2 products) and the browser's local test database; the account is back to 6 categories, 0 products, 0 sales, 0 closings.
- **Checks:** typecheck 0 errors, lint 0 problems, 243/243 unit tests, 283/283 SQL checks, web export OK.
- **Remaining work:** Phase 11.

### 2026-12-12 — Session 12: Phase 11 notifications and smart reminders
- **Notifications:** sync success (only for sales that waited), Action requise (once per refused sale), pending-sales reminder after 2 h, daily closing reminder at a chosen Tunis time; local only, no sale details in the text; taps open Synchronisation or Clôture (validated data only). Details in section C.
- **Settings:** new "Notifications" card in Paramètres (global, synchronisation, pending reminders, closing reminder, time), stored per owner on the device, master switch off by default; permission asked once, on the owner's action, with an explanation; refusal handled with a link to the phone settings.
- **Other changes:** `OfflineProvider` exposes a small device key/value store (`kv`); Clôture tells the notifications that the day is closed; `Button` accepts an optional `accessibilityLabel`; `app.json` adds the `expo-notifications` plugin (green accent).
- **Dependency:** `expo-notifications ~58.1.11` (installed with `npx expo install`).
- **Tests:** `src/lib/notifications/notifications.test.ts` (34). No database change, no new SQL test.
- **Checks:** typecheck 0 errors, lint 0 problems, 277/277 unit tests, 283/283 SQL checks, web export and Android bundle export OK, expo-doctor 20/20.
- **Not done:** physical-device test (no Android device or adb on the PC during the session).
- **Remaining work:** Phase 12, to be defined by the owner.

---

### 2026-12-12 — Session 13: Phase 12 final QA and release preparation
- Audit: README, structure, screens, auth, all 7 migrations (RLS, grants, security-definer functions, triggers), offline queue, notifications, closing and PDF, tests, dependencies, git history (secret scan: only test fixtures; only `.env.example` ever tracked).
- Modified: `src/components/ui/FormSheet.tsx` (full-screen modal with its own safe areas, translucent Android bars, keyboard on Android, sheet shrinks and scrolls), `src/lib/offline/{classify.ts, OfflineProvider.tsx, text.ts}` (no raw server or storage texts; `serverSentence` adds French dates), `src/lib/{sales,closing,stats}/messages.ts` (use `serverSentence`), `src/lib/sales/messages.ts` (removed the unused Phase 6 `chooseSaleId` / `previousSaleRecordedMessage`), tests `src/lib/sales/messages.test.ts` and `src/lib/offline/sync.test.ts`, `src/app/(tabs)/parametres.tsx` (version line), `package.json` / `package-lock.json` (`npx expo install --fix`: expo 58.1.3, expo-router 58.1.0, expo-sqlite 58.0.19; expo-file-system resolved to 58.0.18 in the lockfile), README (Developer guide, checklists, issue classification).
- Created: `eas.json`.
- Tests (owner's PC): typecheck 0, lint 0, jest 274/274, SQL 283/283, expo-doctor 20/20, exports web / android / ios OK, npm audit 22 moderate / 0 high / 0 critical.
- Live: 28/28 server checks and the app checks listed in section E with temporary TEST P12 data (removed afterwards, see section E).

### 2026-12-12 — Session 14: Phase 13 branding and Android release preparation
- Created: `assets/brand/cafemanager-tile.svg`, `assets/brand/cafemanager-symbol.svg`, `assets/images/notification-icon.png`, `src/lib/auth/sessionStorage.ts` and its test.
- Replaced: `assets/images/{icon,android-icon-foreground,android-icon-background,android-icon-monochrome,splash-icon,favicon}.png`. Deleted: `assets/expo.icon/` (Expo placeholder iOS icon).
- Modified: `app.json` (iOS icon, adaptive background `#003F2E`, splash `#003F2E` / 240, notification icon and colour, `blockedPermissions`, expo-secure-store plugin without Face ID), `src/lib/supabase.ts` (secure session storage), `package.json` / `package-lock.json` (expo-secure-store ~58.0.4 via `npx expo install`), README.
- Tests (owner's PC): typecheck 0, lint 0, jest 21 suites / 283 tests, SQL 283/283, expo-doctor 20/20, web and android exports OK, `eas.json` validated with `@expo/eas-json`, Android manifest checked by introspection.

### 2026-12-21 — Session 15: Phase 14 inventory management
- Created: `supabase/migrations/20261221120000_stock_management.sql`, `supabase/tests/stock_test.sql`; `src/lib/stock/` (quantity, stock, validation, messages, api and 2 test files); `src/lib/offline/stockStore.ts`, `stockSync.test.ts`; `src/components/stock/` (6 components); `src/app/(tabs)/stock.tsx`, `src/app/mouvements.tsx`.
- Modified: the offline queue (`schema`, `store`, `classify`, `sync`, `status`, `OfflineProvider`), notifications (stock alerts), the screens Accueil, Vente, Historique, Paramètres, Produits, Clôture, Synchronisation and their components, `src/theme/colors.ts` (brand colours), `src/types/models.ts`, the two SQL test scripts, `docs/architecture.md`, README.
- Fixed on the way: the synchronisation banner had lost its background and row layout (`<Link asChild>` drops a style given as a function), it now opens the screen with `router.push`; the tab labels use the full width now that there are six tabs; `src/lib/sales/filters.test.ts` failed to load in the cloud environment before any change (Expo's native SQLite class is missing there), it now mocks the Supabase client.
- Tests: typecheck 0, lint 0, jest 24 suites / 321 tests, SQL 369/369 (PGlite and PostgreSQL 16), expo-doctor 18/20 (network), exports OK. Not run: physical phone, live Supabase project.

### 2026-12-21 — Session 15 (continued): Phase 14 review fixes
Final review of pull request 1 asked for by the owner; four findings fixed with regression tests.
- **Sale screen could freeze** (`OfflineProvider.tsx`, `lib/stock/api.ts`): after a sale, the app waited for a stock download without a time limit. The download no longer holds the confirmation, stock requests stop after 10 s, and a cart confirmed twice is one sale. Tests: `OfflineProvider.test.tsx` (new), `lib/stock/api.test.ts`.
- **Stock depended on the phone's clock** (`stockStore.ts`, `store.ts`, local database version 3): replaced by a counter. Tests: `stockSync.test.ts` (clock ahead then corrected, jumps both ways, operation confirmed during a download, upgrade from version 2).
- **Closing did not mention unsent sales** (`cloture.tsx`, `ConfirmCloseSheet.tsx`, new `lib/closing/unsent.ts`): French warning on the page and in the confirmation, link to Synchronisation; the sales are never changed. Test: `unsent.test.ts`.
- **Cancellation after two unit changes** (`20261221120000_stock_management.sql`, not applied anywhere yet): an old quantity is no longer added to a newer count. The file is now one explicit transaction. Tests: `stock_test.sql`.
- Checked again in the web build against a local PostgreSQL: sale confirmed while the stock download never answers, refused sale, offline sale, closing warning, synchronisation, cancellation, closing with a refused sale kept on the device. The migration left 20 existing sales, their lines, the products and a closing unchanged. The concurrency check gave the same results as before.
- Results: see section F.

### 2026-12-22 — Session 16: Phase 15.1 purchase lots and FIFO costs
- Created: `supabase/migrations/20261222120000_stock_lots_fifo.sql`, `supabase/tests/lots_test.sql`, `lots_upgrade_before.sql`, `lots_upgrade_after.sql`.
- Modified: `src/lib/offline/schema.ts` (version 4), `src/lib/offline/stockStore.ts`, `stockSync.test.ts`, `src/lib/stock/api.ts`, `src/lib/stock/validation.ts`, `src/types/models.ts`, `scripts/test-db-lite.mjs` and `scripts/test-db.sh` (lots, migration on existing data, simultaneous requests), `docs/architecture.md`, README.
- Owner's review: opening lots take the recorded purchase price when it is above zero and the unit never changed (first version: always unknown); stock date separate from the purchase date; origin of each cost; `set_lot_cost`. Created `supabase/reports/opening_lots_preview.sql`.
- Owner's second review: the report proves the unit from the whole history and no longer says "Unité changée" without evidence. Created `preview_history_before.sql` and `preview_history_after.sql`; both test scripts run them.
- Then, with the owner's approval, the migration uses exactly the same rule, and stock without any movement gets a lot of unknown cost instead of stopping the migration.
- The concurrency checks were also run with the per-owner lock removed from a temporary copy: they fail, as they should.
- Results: see section F. Not run: physical phone, live Supabase project. No migration applied. Committed to a branch with a pull request after the owner's approval.
- 2026-12-22, live project: Phase 14 found completely applied by a read-only diagnostic run by the owner, after a run of the file had failed with `relation "product_stock" already exists`. No repair needed. The diagnostic counted 3 products, 6 sales and 7 sale lines. Phase 15.1 is absent.
- 2026-12-22, checks before the live migration (nothing applied, committed or merged). On the owner's PC (Windows, Node 26.2): installed packages brought to the versions of `package-lock.json`, then expo-doctor 20/20, typecheck 0 errors (after `npx expo customize tsconfig.json` regenerated outdated route types), lint 0 problems, jest 341/341, `npm run test:db` 513/513. In a separate local test database (PostgreSQL 16 + PostgREST, no real data, simulated sign-in), the exported web app of this phase was driven in Chromium: first count, sale over two lots (cost 3.700 DT), kept sale price, cancellation back to the original lots, unknown cost, untracked product, offline sale sent again after a lost answer (one sale, one deduction), gross revenue: all as expected. The purchase with a cost was sent through the server function, because no screen has it before Phase 15.3. Not run: physical phone, live project, profitability screens (Phase 15.7).
- 2026-12-22, final preparation of the live migration (still not applied). Migration file read again in full: no change needed. The owner validated a JSON backup of the live rows (kept on their PC, outside the repository; sign-in accounts and structure not included) and reported the 9 read-only pre-migration checks as OK. The migration was then rehearsed on a temporary PostgreSQL 16 database loaded with that backup: 3 products, 6 sales and 7 sale lines identical before and after, no lot created, all 194 objects as expected, a second run refused without any change, then a tracked sale (FIFO cost 3.700 DT), its cancellation and the cancellation of an old sale worked. On the owner's PC: web, Android and iOS exports succeeded; typecheck, lint, 341 app tests and 513 SQL checks passed; 519/519 on PostgreSQL 16.
- 2026-12-22, live project: the owner applied `20261222120000_stock_lots_fifo.sql` in the SQL Editor, then ran the read-only verification, and reported `VERDICT = COMPLET` (194 objects as expected, 0 missing, 0 different, 0 in excess, every data and consistency check OK). No code or SQL file changed since the last test run, so its results stand. Not done yet: a sale and a cancellation in the app on the live project, physical phone.

### 2026-12-22 — Session 17: Phases 15.2 to 15.7
- Phase 15.1 merged (pull request 3, `3ba389a`), then the rest of Phase 15 built on it from the owner's evening brief.
- Created: the two migrations of 2026-12-23, `purchases_test.sql`, `purchases_upgrade_before.sql`, `purchases_upgrade_after.sql`, the screens `achats.tsx` and `rentabilite.tsx`, `src/components/profit/`, `src/lib/profit/`, and the new files of `src/components/stock/`, `src/lib/stock/` and `src/components/ui/` listed in section D.
- Rewritten: Stock tab, movement history. Extended: Statistiques (new section, period names), `BarChart` (values below zero), stock sheet and settings, offline schema (version 5). Vente: the stock line was removed from the tiles.
- Choices left open by the brief: a purchase is a stock entry, without a second table; a price of zero is refused; a sale line partly of unknown cost is left out of profit as a whole; losses are shown separately from gross profit; no entry of charges.
- Checked in the exported web app (Chromium, 420 px) against a temporary local PostgreSQL 16 + PostgREST with made-up products and simulated sign-in: count, purchase, wrong price corrected, FIFO sale over two lots (3.700 DT), unknown cost, loss, price completed for the rest only, filters and search, partial profit of 3.300 DT on 9.000 DT of sales, sale cancelled, partly used purchase cancelled, purchase made offline and sent once. Without the two migrations, sales still work and the new screens say what is missing.
- The two migrations were rehearsed on a temporary database with 3 products, 6 sales and 7 sale lines, with and without stock: existing data kept, 218 objects as expected, a second run refused without any change.
- Second pass over the brief, same day: purchase typed as a total, price of a partly used purchase corrected (past sale unchanged), inventory difference, change of unit with a new price, "Stock insuffisant" in Vente, loss made offline and sent once, pages of 50 rows, category filter, widths of 320 and 1280 px. One fix: a corrected or partly cancelled purchase now also shows the amount counted in the total.
- Committed on branch `claude/phase-15-achats-stock-rentabilite` with the owner's approval, pull request to `main` opened, not merged.
- Not done that day: live migrations, merge, physical phone.
- 2026-12-23 (Tunis time), live project, with the owner's explicit approval, sales stopped and no operation waiting on the devices (confirmed by the owner). A JSON backup of the 11 tables was taken with one `SELECT`, checked and kept on the owner's PC, outside the repository. `20261223120000_purchases_losses.sql` was run once and checked (206 objects as expected, rows unchanged), then `20261223130000_profit_reports.sql` once. The read-only verification returned `VERDICT = COMPLET`: 218 objects as expected, 0 missing, 0 different, 0 in excess, the four consistency checks OK, 3 products, 6 sales, 7 sale lines and no stock row. The rows of the 11 tables were identical to the backup. No code or SQL file changed since the last test run, so its results stand.
- Not done yet: merge, new screens with the live data, physical phone. The rollback and the restore of a backup were tried on temporary databases only, never on Supabase.

## H. Business Rules

1. **Currency is TND** (Tunisian dinar, DT).
2. **Financial values are stored as integer millimes** (1.500 DT = 1500 millimes). Never use floating-point numbers for money.
3. **Historical sales preserve their original product prices.** Each sale line stores a snapshot of the product name and unit price at sale time; a later price change never modifies history.
4. **Cancelled sales are excluded from revenue calculations** and from quantities sold. They stay visible in history with their status.
5. **Revenue means gross revenue**, not net profit.
6. **Products without sales must appear with zero values** (0 sold, 0 DT). A day without sales shows 0 DT.
7. **Business dates use the `Africa/Tunis` time zone** to define days.
8. **Stock tracking is optional per product** (Phase 14). A tracked product cannot be sold beyond its stock; an untracked product is sold without limit. Stock changes only through recorded movements, which are never edited or deleted.
9. **Offline sales must not be lost.**
10. **Synchronisation must prevent duplicate transactions** (device-generated unique IDs, idempotent sync).
11. **The cost of a sale is FIFO, recorded once and never recalculated** (Phase 15.1). An unknown cost is shown as unknown, never counted as zero.
12. **Gross profit covers only the sales whose cost is known, and says so** (Phase 15). Purchases are never added to the cost of sales. A purchase is cancelled or corrected without touching what was already sold.

Calculation rules from the spec:

| Indicator | Rule |
|---|---|
| Line total | Quantity × unit price recorded at sale time |
| Daily revenue | Sum of validated sales for the chosen date |
| Quantity sold | Sum of the product's sale-line quantities |
| Product revenue | Sum of the product's line subtotals |
| Share in % | (Product revenue / total revenue) × 100 |
| Best-selling product | Largest quantity sold |
| Least-selling product | Smallest quantity sold among active products; flag zero-sale products |

Additional rules: a deactivated product cannot be sold but stays in old reports; only **one daily closing per date** (a second one is refused, or goes through an explicit, controlled reopening); quantities and prices must be positive.

---

## I. Known Problems and Decisions

### Known bugs
- None known.

### Remaining issues before a public release (Phase 12 classification)
- **Critical:** none found.
- **High:** no test yet on a physical Android or iOS phone (native SQLite, airplane mode, PDF share sheet, notifications, keyboard and safe areas); no APK built yet (EAS login needed).
- **Medium:** secure session storage untested on a real phone (unit tests only); 22 moderate npm advisories in build tooling (no runtime code); no production binary has been built or installed yet; Supabase Free plan (pauses after inactivity, daily backups only).
- **Low:** rejected offline sales cannot be archived from the app; reminders are planned 7 days ahead (stop if the app is not opened for a week); a day closed on another device can still get its reminder; search needs the exact sale number.

### Technical limitations
- PostgreSQL is not installed on the owner's PC: SQL tests run there with PGlite (`npm run test:db`), which is real PostgreSQL in WebAssembly but with a stub `auth` schema, not Supabase itself.
- Notifications (Phase 11) are untested on a physical phone; see the platform limits in section C.
- Not yet tested on a physical Android or iOS device (only bundle exports and a web render). Offline mode was tested on the web only (simulated offline); the native SQLite file and real airplane-mode transitions are untested.
- A sale marked "Action requise" stays on the device (never deleted, never resent); there is no button yet to archive it once the owner has dealt with it.
- Sales saved on a device are sent only by that device, after a sign-in with the same account; if the app is uninstalled or its data cleared before synchronisation, those sales are lost (nothing else holds them).
- Offline, Vente uses the prices of the last catalog copy; a price changed on the server meanwhile is not known until the next online load (the sale keeps the price that was shown, as in Phase 6).
- Statistics, history, closing and PDF need the connection; offline they show their error state (Vente keeps working).
- In the build environment `npx expo install` cannot reach `api.expo.dev`; use `EXPO_OFFLINE=1 npx expo install <pkg>` there. On your own computer the normal command works.

- Stock (Phase 14): each product has its own stock, without recipes (two products cannot share one ingredient); the purchase price in the settings is not the price of later purchases (the real costs are in the lots; it is asked only with a count and serves as the cost of that stock); settings and activation need a connection. Between two devices, an offline sale is only checked when it reaches the server, so it can be refused then. If stock is counted on one device while another still holds offline sales, those sales are deducted after the count: synchronise every device before counting. An offline sale of a product whose tracking starts later is deducted when it arrives.
- Costs: sales made with an unknown cost stay out of profit for good, even if the price of the rest is completed later. The recorded price is one figure: if the stock was bought at several prices, the first lot cannot show it. The date of an entry without a purchase date comes from the phone, like its time.
- Profit (Phase 15): prepared drinks have no recipe, so the cost of an express is only that of the one stock it is linked to. There is no entry of charges, so no net profit. Stock found by a count has an unknown cost until the owner completes it. In the web version only, a screen never opened since the page was loaded cannot open without a connection (its code is downloaded on demand); reload the page once the connection is back. A purchase is for one product: an invoice with several products is typed as several purchases with the same reference.
- An owner account that has sales cannot be deleted from the Supabase dashboard (`sale_items` keeps its products, since Phase 3).

- The closing warning knows only the sales of the device that closes: another phone with unsent sales must be synchronised first.
- The waiting time before an automatic retry still uses the phone's clock (Phase 10). If the clock is set back while a retry is planned, the queue may wait until that time; "Synchroniser maintenant" sends it at once.

### Pending decisions
- Closing behaviour on a second attempt: **refused** (unique constraint + `close_day` check under the per-owner lock). New sales and cancellations on a closed day are refused too; Phase 10: a sale still on a device when its day is closed is refused by the server and stays there as "Action requise" (synchronise before closing). There is no reopening: a closing is final; a controlled reopening only if the owner asks.
- Whether to commit the specification PDF under `docs/`.

### Important architecture decisions
- **Expo SDK 58** (latest stable at start), React Native 0.88, React 19.3, TypeScript 6.
- **Expo Router** with JS bottom tabs (`expo-router/js-tabs`) for full styling control.
- **StyleSheet + theme tokens instead of NativeWind**: the owner's latest brief does not require NativeWind, and it avoids a fragile Tailwind/Babel setup on a brand-new SDK. All colours come from `src/theme/colors.ts`.
- **Money as integer millimes everywhere**; typed amounts parsed from strings, never via floats; `lineTotal` and `sumMillimes` reject non-integers.
- **Percentages as integer basis points** (52.94 % = 5294), rounded half up, from integer millimes.
- **Business day** computed with `Intl` in `Africa/Tunis`, independent of the device zone.
- Product name and price snapshot on each sale line; device-generated UUIDs as sale primary keys, so `record_sale` is idempotent.
- **Sales are written only through security-definer SQL functions**; clients have read-only access to `sales`, `sale_items`, `daily_closures`. Totals are recomputed on the server.
- `sale_number` is assigned by the server per owner (sequential, locked per owner). Offline sales show "Vente locale" + the start of their id until the server gives them a number.
- Supabase session stored with `expo-sqlite/localStorage` until Phase 12; since Phase 13 in expo-secure-store on Android / iOS (chunked, old session moved once), browser localStorage on web.
- **Auth:** email + password for one owner, created in the dashboard; no sign-up screen. Route protection with Expo Router `Stack.Protected`. Sign-out uses scope `local` so it works offline, and warns when sales are not yet on the server (Phase 10).
- **Charts without a library.** `react-native-gifted-charts` was planned, but simple bar charts built with views (`src/components/stats/BarChart.tsx`) cover the needs, add no dependency (no `react-native-svg`), work in Expo Go and on the web, and stay readable on a phone (bars share the width or scroll horizontally; tap a bar for its value).
- **Statistics in one request:** `stats_report` (security invoker, RLS applies) returns totals, comparison, days, hours, products and categories as JSON. The app checks every number is a non-negative integer before showing it.
- **Comparison periods:** a day is compared with the day before; a week or a month with the same days of the previous week or month (1–11 Dec vs 1–11 Nov, cut to the length of a shorter month); a custom range with the range of the same length just before. A period that contains today stops at today.
- **Weeks start on Monday** (French convention).
- **Average sale** = revenue ÷ number of validated sales, in integer millimes rounded half up. Percent changes and shares are computed from integers (basis points); shares are shown in French ("52,94 %"), amounts keep the Tunisian "5.250 DT" format.
- **Least-selling product** = active product with the smallest quantity, zero-sale products first (and counted in a red line). Deactivated products appear only if they sold in the period, marked "(désactivé)".
- **Category of a sold product** is its current category (a product moved to another category moves its history with it).
- **Gross revenue** is always labelled "brut" with the sentence "Ce n'est pas le bénéfice" under the figures.
- **Products: deactivate instead of delete once sold.** A product that appears in a sale cannot be deleted (foreign key); the app explains this and offers the "Disponible à la vente" switch. Never-sold products can be deleted.
- **Categories can be deleted only when empty**; the order is the `sort_order` column, changed with up/down buttons (new categories go last).
- **Price cap 10 000 DT** per product, in the form and in the database, to catch amounts typed in millimes by mistake.
- Forms are mounted fresh each time they open (new React key), so they need no reset effect.
- **One sale per confirmation, even with retries.** The device generates the sale UUID; `record_sale` returns the existing sale for a known id. After a network failure the app keeps that id and reuses it for "Réessayer". Since Phase 10 each confirmed sale is saved on the device with its id first and the queue resends that same id until the server answers, so a lost answer, a retry or a restart never records it twice (`src/lib/offline/`).
- **Prices in a sale come from the device** (the price shown when the sale is made, which is what makes offline sales possible); the server checks that each product belongs to the owner and that prices and quantities are within limits, and recomputes all totals. A deactivated product is not offered for sale in the app; the server still accepts it so that a sale prepared before the deactivation (later: offline) is not lost.
- **Closings are snapshots.** `close_day` stores every figure computed by the database at closing time, plus the café name; the history and the PDF read only that snapshot, never the live sales, so a later product rename or price change does not alter a closing. The owner confirms exactly what is stored: the app sends the reviewed sales count, revenue and cancelled count, and the server refuses if they changed.
- **Closings cannot change silently:** no update or delete (trigger), and a SHA-256 fingerprint of all stored figures checked by `closure_intact` on every read; a closing that fails the check is shown in red as "Clôture modifiée" and its PDF says so.
- **PDF from HTML** with `expo-print` (no PDF library), A4 portrait, system fonts; the file is renamed `Cloture-AAAA-MM-JJ.pdf` before sharing.
- **Cancellation never deletes:** `cancel_sale` marks the sale "cancelled" with the time and optional reason; it stays in history and every revenue/statistics function counts validated sales only. A sale of a closed day cannot be cancelled.
- **History filters run in the database** (`filtered_sales`, `sales_history_summary`, security invoker): only one page of 30 sales and one small JSON summary travel, never the whole history; the summary covers every matching sale, not only the loaded page. A product filter keeps whole sales (all their lines); the summary then adds that product's own quantity and revenue so both readings are visible.
- **Local-first sales (Phase 10):** one path for every sale (device first, then queue), so online and offline behave the same and a confirmed sale is never lost; pending sales are never mixed into server figures.
- **Sale-number search on submit only**, not on each keystroke (no debounce timer needed, no wasted requests on a phone network).

- **Stock in its own tables** (Phase 14): `products` is untouched, so older app versions and existing data keep working, and "never configured" is simply "no row".
- **Costs in their own tables** (Phase 15.1): `products`, `sales` and `sale_items`, which the sales screens read, contain no cost, and closings and statistics are unchanged.
- **Costs are computed by the server only**, so two devices can never use the same lot unit twice.
- **Stock refusals use `P0001` with a hint** (`stock_insufficient`, `stock_conflict`, `stock_unit`, `stock_untracked`): an app version that does not know them shows the French message instead of blocking its queue.
- **Corrections are compare-and-set:** the count is sent with the stock seen on the device, so a newer server value is never overwritten.

### Solutions already attempted
- Pushing from the cloud copy failed with 403 (Claude GitHub App not installed). Solved on 2026-12-11 by pushing from the owner's PC with its own git credentials.

---

## J. Next Steps

The first item is the exact next task.

1. **Owner: approve the merge of the Phase 15 pull request**, then install the new app version and check a real purchase, a sale and its cancellation.
2. Owner: create a free Expo account, run the commands in "Production build (EAS)", install the preview APK on an Android phone and go through the device checklist.
3. Recommended: test Phases 4–11 on an Android phone with Expo Go (`npx expo start`, scan the QR code): airplane mode during sales, notifications (permission, closing reminder, taps), "Partager le rapport PDF" (native share sheet).

