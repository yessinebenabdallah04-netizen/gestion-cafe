#!/usr/bin/env bash
# Runs the Supabase migration and SQL business-rule tests on a throwaway local
# PostgreSQL database. Needs psql and a local server you can connect to
# (set PGHOST/PGUSER/etc. if needed). Usage: npm run test:db
set -euo pipefail
cd "$(dirname "$0")/.."
DB="cafemanager_test_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/00_local_auth_stub.sql
for f in supabase/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f"; done
psql -q -o /dev/null -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/schema_test.sql 2>&1 | sed -E "s/^psql:[^ ]+ NOTICE:  //"
