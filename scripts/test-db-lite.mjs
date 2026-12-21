// Runs the Supabase migrations and the SQL tests in PGlite (PostgreSQL compiled
// to WebAssembly), so no PostgreSQL server is needed. Usage: npm run test:db
// The same files also run on a real PostgreSQL with: npm run test:db:pg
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
];

// psql meta-commands (\set, \o, \echo) are not SQL: drop them.
const sqlOf = (file) =>
  readFileSync(join(root, file), 'utf8')
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('\\'))
    .join('\n');

const db = await PGlite.create({ extensions: { pgcrypto } });
let passed = 0;
const onNotice = (notice) => {
  if (notice.message.startsWith('ok')) passed += 1;
  console.log(notice.message);
};

try {
  for (const file of files) {
    console.log(`\n# ${file}`);
    await db.exec(sqlOf(file), { onNotice });
  }
  console.log(`\nALL DATABASE TESTS PASSED (${passed} checks)`);
} catch (error) {
  console.error(`\nFAILED after ${passed} checks: ${error.message}`);
  process.exitCode = 1;
} finally {
  await db.close();
}
