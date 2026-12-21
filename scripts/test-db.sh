#!/usr/bin/env bash
# Runs the Supabase migrations and SQL tests on a throwaway local PostgreSQL
# database. Needs psql and a local server you can connect to (set
# PGHOST/PGUSER/etc. if needed). Usage: npm run test:db:pg
# Without PostgreSQL, use npm run test:db (PGlite, same files).
set -euo pipefail
cd "$(dirname "$0")/.."
DB="cafemanager_test_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/00_local_auth_stub.sql
for f in supabase/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f"; done
for t in schema_test auth_test catalog_test sales_test stats_test closing_test history_test offline_sync_test stock_test; do
  psql -q -o /dev/null -v ON_ERROR_STOP=1 -d "$DB" -f "supabase/tests/$t.sql" 2>&1 | sed -E "s/^psql:[^ ]+ NOTICE:  //"
done
