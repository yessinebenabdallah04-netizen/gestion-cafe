// Runs the Supabase migrations and the SQL tests in PGlite (PostgreSQL compiled
// to WebAssembly), so no PostgreSQL server is needed. Usage: npm run test:db
// The same files also run on a real PostgreSQL with: npm run test:db:pg, which
// adds simultaneous requests (PGlite has a single connection).
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const skip = process.argv.slice(2); // optional: migration files to leave out
const migrations = readdirSync(join(root, 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql') && !skip.includes(f))
  .sort()
  .map((f) => `supabase/migrations/${f}`);
const files = [
  'supabase/tests/00_local_auth_stub.sql',
  ...migrations,
  'supabase/tests/schema_test.sql',
  'supabase/tests/auth_test.sql',
  'supabase/tests/catalog_test.sql',
  'supabase/tests/sales_test.sql',
  'supabase/tests/stats_test.sql',
  'supabase/tests/closing_test.sql',
  'supabase/tests/history_test.sql',
  'supabase/tests/offline_sync_test.sql',
  'supabase/tests/stock_test.sql',
  'supabase/tests/lots_test.sql',
  'supabase/tests/purchases_test.sql',
];

// The Phase 15.1 migration again, this time on a database that already holds Phase 14 data.
const LOTS = 'supabase/migrations/20261222120000_stock_lots_fifo.sql';
// Its read-only report, kept in a table to compare it with what the migration does.
const PREVIEW = 'supabase/reports/opening_lots_preview.sql';
const upgrade = [
  'supabase/tests/00_local_auth_stub.sql',
  ...migrations.filter((f) => f < LOTS),
  'supabase/tests/preview_history_before.sql',
  'supabase/tests/lots_upgrade_before.sql',
  PREVIEW,
  LOTS,
  'supabase/tests/lots_upgrade_after.sql',
  'supabase/tests/preview_history_after.sql',
  // Then the later migrations (Phase 15.3) on the same data.
  'supabase/tests/purchases_upgrade_before.sql',
  ...migrations.filter((f) => f > LOTS),
  'supabase/tests/purchases_upgrade_after.sql',
];

// psql meta-commands (\set, \o, \echo) are not SQL: drop them.
const sqlOf = (file) =>
  readFileSync(join(root, file), 'utf8')
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('\\'))
    .join('\n');

let passed = 0;
const onNotice = (notice) => {
  if (notice.message.startsWith('ok')) passed += 1;
  console.log(notice.message);
};

try {
  if (migrations.includes(LOTS)) {
    // The report is only useful if it follows the rule of the migration to the letter.
    const [inMigration, inReport] = [LOTS, PREVIEW].map((file) => sqlOf(file).match(/-- <opening-lot-rule>[^]*<\/opening-lot-rule>/)?.[0]);
    if (!inMigration || inMigration !== inReport) throw new Error('the opening-lot rule differs between the migration and the report');
    onNotice({ message: 'ok  - the migration and the report contain the same opening-lot rule' });
  }
  for (const run of migrations.includes(LOTS) ? [files, upgrade] : [files]) {
    const db = await PGlite.create({ extensions: { pgcrypto } });
    try {
      for (const file of run) {
        console.log(`\n# ${file}`);
        await db.exec((file === PREVIEW ? 'create table public.upgrade_preview as\n' : '') + sqlOf(file), { onNotice });
      }
    } finally {
      await db.close();
    }
  }
  console.log(`\nALL DATABASE TESTS PASSED (${passed} checks)`);
} catch (error) {
  console.error(`\nFAILED after ${passed} checks: ${error.message}`);
  process.exitCode = 1;
}
