/**
 * Local SQLite schema, versioned with PRAGMA user_version. Each migration runs
 * once, in its own transaction; a new version only appends a migration.
 *
 * Stored: a copy of the owner's categories and products (read-only cache) and
 * the sales made on this device with their lines and synchronisation state;
 * since Phase 14 also a copy of the stock and the stock movements made here.
 * Never stored: passwords, access or refresh tokens, keys, e-mail addresses.
 * Money is in integer millimes (SQLite INTEGER is 64-bit).
 */
import type { SqlDb } from './sqlDb';

export const MIGRATIONS: readonly string[] = [
  // Version 1 (Phase 10)
  `
  CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE cached_categories (
    owner_id TEXT NOT NULL,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    PRIMARY KEY (owner_id, id)
  );

  CREATE TABLE cached_products (
    owner_id TEXT NOT NULL,
    id TEXT NOT NULL,
    category_id TEXT NOT NULL,
    name TEXT NOT NULL,
    price_millimes INTEGER NOT NULL CHECK (price_millimes > 0),
    is_active INTEGER NOT NULL CHECK (is_active IN (0, 1)),
    PRIMARY KEY (owner_id, id)
  );

  CREATE TABLE catalog_cache_info (
    owner_id TEXT PRIMARY KEY,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE local_sales (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    seq INTEGER NOT NULL UNIQUE,
    sold_at TEXT NOT NULL,
    business_date TEXT NOT NULL,
    total_millimes INTEGER NOT NULL CHECK (total_millimes > 0),
    item_count INTEGER NOT NULL CHECK (item_count > 0),
    status TEXT NOT NULL CHECK (status IN ('pending', 'syncing', 'synced', 'rejected')),
    created_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_attempt_at TEXT,
    next_attempt_at TEXT,
    last_error_code TEXT,
    last_error_message TEXT,
    synced_at TEXT,
    server_sale_number INTEGER,
    server_business_date TEXT,
    server_total_millimes INTEGER
  );
  CREATE INDEX local_sales_queue_idx ON local_sales (owner_id, status, seq);

  CREATE TABLE local_sale_items (
    id TEXT PRIMARY KEY,
    sale_id TEXT NOT NULL REFERENCES local_sales (id) ON DELETE CASCADE,
    line_no INTEGER NOT NULL,
    product_id TEXT NOT NULL,
    product_name TEXT NOT NULL CHECK (length(product_name) BETWEEN 1 AND 80),
    unit_price_millimes INTEGER NOT NULL CHECK (unit_price_millimes > 0 AND unit_price_millimes <= 10000000),
    quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 999),
    subtotal_millimes INTEGER NOT NULL,
    CHECK (subtotal_millimes = quantity * unit_price_millimes),
    UNIQUE (sale_id, line_no),
    UNIQUE (sale_id, product_id)
  );
  `,
  // Version 2 (Phase 14): copy of the server's stock and stock movements made on this device
  `
  CREATE TABLE cached_stock (
    owner_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    name TEXT NOT NULL,
    is_active INTEGER NOT NULL CHECK (is_active IN (0, 1)),
    tracking INTEGER NOT NULL CHECK (tracking IN (0, 1)),
    unit TEXT NOT NULL,
    quantity_milli INTEGER NOT NULL CHECK (quantity_milli >= 0),
    min_milli INTEGER NOT NULL CHECK (min_milli >= 0),
    per_sale_milli INTEGER NOT NULL CHECK (per_sale_milli > 0),
    purchase_price_millimes INTEGER,
    PRIMARY KEY (owner_id, product_id)
  );

  CREATE TABLE stock_cache_info (
    owner_id TEXT PRIMARY KEY,
    requested_at TEXT NOT NULL
  );

  CREATE TABLE local_stock_movements (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    seq INTEGER NOT NULL UNIQUE,
    product_id TEXT NOT NULL,
    product_name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('entry', 'exit', 'correction')),
    unit TEXT NOT NULL,
    quantity_milli INTEGER NOT NULL CHECK (quantity_milli > 0 OR (type = 'correction' AND quantity_milli = 0)),
    expected_milli INTEGER CHECK ((type = 'correction') = (expected_milli IS NOT NULL)),
    reason TEXT,
    occurred_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'syncing', 'synced', 'rejected', 'dismissed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    last_attempt_at TEXT,
    next_attempt_at TEXT,
    last_error_code TEXT,
    last_error_message TEXT,
    synced_at TEXT
  );
  CREATE INDEX local_stock_movements_queue_idx ON local_stock_movements (owner_id, status, seq);
  `,
  // Version 3 (Phase 14 review): stock copies and confirmed operations are ordered by a counter,
  // not by the device clock. Copies ordered by the clock are dropped and downloaded again.
  `
  ALTER TABLE local_sales ADD COLUMN synced_order INTEGER;
  ALTER TABLE local_stock_movements ADD COLUMN synced_order INTEGER;
  ALTER TABLE stock_cache_info ADD COLUMN request_order INTEGER NOT NULL DEFAULT 0;
  DELETE FROM cached_stock;
  DELETE FROM stock_cache_info;
  `,
  // Version 4 (Phase 15.1): what a stock entry cost. Null = unknown (never zero by default). The lots
  // themselves stay on the server, which alone decides which ones a sale uses.
  `
  ALTER TABLE local_stock_movements ADD COLUMN unit_cost_millimes INTEGER
    CHECK (unit_cost_millimes IS NULL OR (type = 'entry' AND unit_cost_millimes BETWEEN 0 AND 10000000));
  ALTER TABLE local_stock_movements ADD COLUMN total_cost_millimes INTEGER
    CHECK (total_cost_millimes IS NULL OR (type = 'entry' AND total_cost_millimes >= 0 AND unit_cost_millimes IS NULL));
  ALTER TABLE local_stock_movements ADD COLUMN purchase_date TEXT CHECK (purchase_date IS NULL OR type = 'entry');
  ALTER TABLE local_stock_movements ADD COLUMN purchase_reference TEXT CHECK (purchase_reference IS NULL OR type = 'entry');
  `,
  // Version 5 (Phase 15.3): supplier of a purchase, and losses. A loss is an exit with its own flag: the
  // type column keeps the CHECK of version 2, so the table and its waiting rows are not rebuilt.
  `
  ALTER TABLE local_stock_movements ADD COLUMN supplier TEXT CHECK (supplier IS NULL OR type = 'entry');
  ALTER TABLE local_stock_movements ADD COLUMN is_loss INTEGER NOT NULL DEFAULT 0 CHECK (is_loss = 0 OR (is_loss = 1 AND type = 'exit'));
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

/** Brings the local database to the latest version. Safe to call at every start. */
export async function migrate(db: SqlDb): Promise<number> {
  await db.exec('PRAGMA foreign_keys = ON');
  const row = await db.first<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;
  if (current > SCHEMA_VERSION) {
    throw new Error(`Base locale plus récente que l’application (version ${current}).`);
  }
  for (let version = current; version < SCHEMA_VERSION; version++) {
    await db.transaction(async (tx) => {
      for (const statement of splitStatements(MIGRATIONS[version])) await tx.run(statement);
      await tx.run(`PRAGMA user_version = ${version + 1}`);
    });
  }
  return SCHEMA_VERSION;
}

function splitStatements(sql: string): string[] {
  return sql
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}
