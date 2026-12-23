#!/usr/bin/env bash
# Runs the Supabase migrations and SQL tests on throwaway local PostgreSQL
# databases, then simultaneous requests from several connections. Needs psql
# and a local server you can connect to (set PGHOST/PGUSER/etc. if needed).
# Usage: npm run test:db:pg
# Without PostgreSQL, use npm run test:db (PGlite, same files, one connection).
set -euo pipefail
cd "$(dirname "$0")/.."
DB="cafemanager_test_$$"
trap 'dropdb --if-exists "$DB"; dropdb --if-exists "${DB}_upgrade"' EXIT
LOTS=supabase/migrations/20261222120000_stock_lots_fifo.sql

run() { psql -q -v ON_ERROR_STOP=1 -d "$1" -f "$2"; }
check() { psql -q -o /dev/null -v ON_ERROR_STOP=1 -d "$1" -f "$2" 2>&1 | sed -E "s/^psql:[^ ]+ NOTICE:  //"; }

# The report is only useful if it follows the rule of the migration to the letter.
rule() { sed -n '/<opening-lot-rule>/,/<\/opening-lot-rule>/p' "$1"; }
[[ -n "$(rule "$LOTS")" && "$(rule "$LOTS")" == "$(rule supabase/reports/opening_lots_preview.sql)" ]] || { echo "FAIL - the opening-lot rule differs between the migration and the report"; exit 1; }
echo "ok  - the migration and the report contain the same opening-lot rule"

createdb "$DB"
run "$DB" supabase/tests/00_local_auth_stub.sql
for f in supabase/migrations/*.sql; do run "$DB" "$f"; done
for t in schema_test auth_test catalog_test sales_test stats_test closing_test history_test offline_sync_test stock_test lots_test purchases_test; do
  check "$DB" "supabase/tests/$t.sql"
done

# The Phase 15.1 migration on a database that already holds Phase 14 data.
createdb "${DB}_upgrade"
run "${DB}_upgrade" supabase/tests/00_local_auth_stub.sql
for f in supabase/migrations/*.sql; do [[ "$f" < "$LOTS" ]] && run "${DB}_upgrade" "$f"; done
run "${DB}_upgrade" supabase/tests/preview_history_before.sql
check "${DB}_upgrade" supabase/tests/lots_upgrade_before.sql
# Its read-only report, kept in a table to compare it with what the migration does.
{ echo "create table public.upgrade_preview as"; cat supabase/reports/opening_lots_preview.sql; } | psql -q -v ON_ERROR_STOP=1 -d "${DB}_upgrade"
run "${DB}_upgrade" "$LOTS"
check "${DB}_upgrade" supabase/tests/lots_upgrade_after.sql
check "${DB}_upgrade" supabase/tests/preview_history_after.sql
# Then the later migrations (Phase 15.3) on the same data.
run "${DB}_upgrade" supabase/tests/purchases_upgrade_before.sql
for f in supabase/migrations/*.sql; do [[ "$f" > "$LOTS" ]] && run "${DB}_upgrade" "$f"; done
check "${DB}_upgrade" supabase/tests/purchases_upgrade_after.sql

# Simultaneous requests: one connection each, all started together.
OWNER=d1000000-0000-0000-0000-000000000001
PRODUCT=d4000000-0000-0000-0000-000000000001
as_owner() { psql -qAt -v ON_ERROR_STOP=1 -d "$DB" -c "set role authenticated" -c "select set_config('request.jwt.claim.sub', '$OWNER', false)" -c "$1" 2>&1; }
sale() { echo "select record_sale(jsonb_build_object('id', 'd6000000-0000-0000-0000-$(printf %012d "$1")', 'sold_at', '2026-12-15T10:00:00Z', 'items', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'product_id', '$PRODUCT', 'product_name', 'P', 'unit_price_millimes', 1000, 'quantity', $2))))"; }
entry() { echo "select record_stock_movement(jsonb_build_object('id', 'd5000000-0000-0000-0000-$(printf %012d "$1")', 'product_id', '$PRODUCT', 'type', 'entry', 'unit', 'piece', 'quantity_milli', $2, 'unit_cost_millimes', $3, 'purchase_date', '2026-12-0$1'))"; }
expect() {
  local got; got=$(psql -qAt -d "$DB" -c "$1")
  if [[ "$got" != "$2" ]]; then echo "FAIL - $3 : expected $2, got $got"; exit 1; fi
  echo "ok  - $3"
}
psql -q -v ON_ERROR_STOP=1 -d "$DB" -c "insert into auth.users (id, email) values ('$OWNER', 'concurrent@example.test')" \
  -c "insert into products (id, owner_id, category_id, name, price_millimes) select '$PRODUCT', '$OWNER', id, 'P', 1000 from categories where owner_id = '$OWNER' and name = 'Autre'"
as_owner "select configure_stock(jsonb_build_object('id', gen_random_uuid(), 'product_id', '$PRODUCT', 'tracking', true, 'unit', 'piece', 'quantity_milli', 0))" > /dev/null
as_owner "$(entry 1 5000 100)" > /dev/null
as_owner "$(entry 2 5000 200)" > /dev/null

for i in $(seq 1 16); do as_owner "$(sale "$i" 1)" > /dev/null || true & done; wait
expect "select count(*) || '/' || sum(cogs_millimes) from sale_item_costs where owner_id = '$OWNER'" "10/1500" "16 simultaneous sales for 10 units: 10 accepted, each lot unit used once"
expect "select string_agg(remaining_milli || '@' || remaining_cost_millimes, ' ' order by seq) from stock_lots where owner_id = '$OWNER'" "0@0 0@0" "both lots end exactly empty"

for _ in $(seq 1 8); do as_owner "select cancel_sale(id, null) from sales where owner_id = '$OWNER' order by sale_number limit 1" > /dev/null & done; wait
expect "select sum(remaining_milli) || '/' || (select count(*) from stock_movements where owner_id = '$OWNER' and type = 'sale_cancel') from stock_lots where owner_id = '$OWNER'" "1000/1" "8 simultaneous cancellations of one sale restore once"

for _ in $(seq 1 8); do as_owner "$(entry 3 5000 300)" > /dev/null & done; wait
expect "select count(*) from stock_lots where owner_id = '$OWNER'" "3" "8 simultaneous copies of one purchase make one lot"
for _ in $(seq 1 8); do as_owner "$(sale 100 3)" > /dev/null & done; wait
expect "select quantity_milli from product_stock where owner_id = '$OWNER'" "3000" "8 simultaneous copies of one sale consume once"
expect "select string_agg(-a.quantity_milli || '@' || -a.cost_millimes, ' ' order by a.position) from stock_lot_allocations a join stock_movements m on m.id = a.movement_id where m.sale_id = 'd6000000-0000-0000-0000-000000000100'" "1000@100 2000@600" "with one allocation, oldest lot first"

# Phase 15.3: a purchase cancelled while it is being sold, and cancelled several times at once.
as_owner "$(entry 4 4000 400)" > /dev/null
PURCHASE=d5000000-0000-0000-0000-000000000004
cancel() { echo "select cancel_purchase(jsonb_build_object('id', '$1', 'purchase_id', '$PURCHASE', 'remaining_milli', 4000))"; }
for i in $(seq 1 8); do as_owner "$(cancel "d7000000-0000-0000-0000-$(printf %012d "$i")")" > /dev/null || true & done
for i in $(seq 201 204); do as_owner "$(sale "$i" 1)" > /dev/null || true & done; wait
expect "select count(*) from stock_movements where purchase_id = '$PURCHASE'" "1" "8 simultaneous cancellations of one purchase take it back once"
expect "select (st.quantity_milli = sum(l.remaining_milli))::text || ' ' || (select coalesce(sum(remaining_milli), 0) from stock_lots where movement_id = '$PURCHASE') from product_stock st join stock_lots l using (product_id) where st.owner_id = '$OWNER' group by st.quantity_milli" "true 0" "sales made meanwhile leave stock and lots in agreement"
echo 'CONCURRENCY TESTS PASSED'
