/**
 * Local data of the offline mode: catalog cache and sales queue. Every write
 * that touches more than one row runs in one transaction. No React here, so
 * the rules are tested with a real SQLite database (see store.test.ts).
 */
import { toBusinessDate } from '@/lib/dates';
import { lineTotal, sumMillimes, type Millimes } from '@/lib/money';
import { MAX_LINES, MAX_QUANTITY, type SalePayload } from '@/lib/sales/cart';
import { shortageMessage } from '@/lib/stock/stock';
import type { Category, Product } from '@/types/models';

import { STOCK_INSUFFICIENT } from './classify';
import type { SqlDb, SqlTx } from './sqlDb';
import { loadStock, nextOrder, nextSeq } from './stockStore';

export const MAX_PRICE_MILLIMES = 10_000_000;

// ---- meta ----------------------------------------------------------------------

export async function getMeta(db: SqlDb, key: string): Promise<string | null> {
  return (await db.first<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]))?.value ?? null;
}

export async function setMeta(db: SqlDb, key: string, value: string): Promise<void> {
  await db.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [
    key,
    value,
  ]);
}

/** Random identifier of this installation, sent as device_id with each sale (no personal data). */
export async function getDeviceId(db: SqlDb, newId: () => string): Promise<string> {
  return db.transaction(async (tx) => {
    const row = await tx.first<{ value: string }>("SELECT value FROM meta WHERE key = 'device_id'");
    if (row) return row.value;
    const id = newId();
    await tx.run("INSERT INTO meta (key, value) VALUES ('device_id', ?)", [id]);
    return id;
  });
}

// ---- catalog cache ---------------------------------------------------------------

export type CachedCatalog = { categories: Category[]; products: Product[]; updatedAt: string };

export class CacheError extends Error {}

/**
 * Replaces the owner's cached catalog with the latest server copy, atomically.
 * Refuses (and keeps the previous cache) if any product or category is invalid.
 */
export async function saveCatalog(
  db: SqlDb,
  ownerId: string,
  catalog: { categories: readonly Category[]; products: readonly Product[] },
  now: Date,
): Promise<void> {
  for (const c of catalog.categories) {
    if (!c.id || !c.name || !Number.isInteger(c.sort_order)) throw new CacheError('Catégorie invalide');
  }
  const categoryIds = new Set(catalog.categories.map((c) => c.id));
  for (const p of catalog.products) {
    if (!p.id || !p.name || !categoryIds.has(p.category_id)) throw new CacheError('Produit invalide');
    if (!Number.isSafeInteger(p.price_millimes) || p.price_millimes <= 0 || p.price_millimes > MAX_PRICE_MILLIMES) {
      throw new CacheError('Prix invalide');
    }
  }
  await db.transaction(async (tx) => {
    await tx.run('DELETE FROM cached_categories WHERE owner_id = ?', [ownerId]);
    await tx.run('DELETE FROM cached_products WHERE owner_id = ?', [ownerId]);
    for (const c of catalog.categories) {
      await tx.run('INSERT INTO cached_categories (owner_id, id, name, sort_order) VALUES (?, ?, ?, ?)', [
        ownerId,
        c.id,
        c.name,
        c.sort_order,
      ]);
    }
    for (const p of catalog.products) {
      await tx.run(
        'INSERT INTO cached_products (owner_id, id, category_id, name, price_millimes, is_active) VALUES (?, ?, ?, ?, ?, ?)',
        [ownerId, p.id, p.category_id, p.name, p.price_millimes, p.is_active ? 1 : 0],
      );
    }
    await tx.run(
      'INSERT INTO catalog_cache_info (owner_id, updated_at) VALUES (?, ?) ON CONFLICT (owner_id) DO UPDATE SET updated_at = excluded.updated_at',
      [ownerId, now.toISOString()],
    );
  });
}

/** The owner's cached catalog, or null when this device never loaded it online. */
export async function loadCatalog(db: SqlDb, ownerId: string): Promise<CachedCatalog | null> {
  const info = await db.first<{ updated_at: string }>('SELECT updated_at FROM catalog_cache_info WHERE owner_id = ?', [
    ownerId,
  ]);
  if (!info) return null;
  const categories = await db.all<{ id: string; name: string; sort_order: number }>(
    'SELECT id, name, sort_order FROM cached_categories WHERE owner_id = ? ORDER BY sort_order, name',
    [ownerId],
  );
  const products = await db.all<{
    id: string;
    category_id: string;
    name: string;
    price_millimes: number;
    is_active: number;
  }>('SELECT id, category_id, name, price_millimes, is_active FROM cached_products WHERE owner_id = ? ORDER BY name', [
    ownerId,
  ]);
  const at = info.updated_at;
  return {
    updatedAt: at,
    categories: categories.map((c) => ({ ...c, owner_id: ownerId, created_at: at, updated_at: at })),
    products: products.map((p) => ({
      ...p,
      owner_id: ownerId,
      is_active: p.is_active === 1,
      image_url: null,
      created_at: at,
      updated_at: at,
    })),
  };
}

// ---- sales queue -------------------------------------------------------------------

export type LocalSaleStatus = 'pending' | 'syncing' | 'synced' | 'rejected';

export type LocalSaleItem = {
  id: string;
  lineNo: number;
  productId: string;
  productName: string;
  unitPriceMillimes: Millimes;
  quantity: number;
  subtotalMillimes: Millimes;
};

export type LocalSale = {
  id: string;
  ownerId: string;
  deviceId: string;
  seq: number;
  soldAt: string;
  /** Africa/Tunis date computed on the device; the server computes its own and decides. */
  businessDate: string;
  totalMillimes: Millimes;
  itemCount: number;
  status: LocalSaleStatus;
  createdAt: string;
  attempts: number;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  syncedAt: string | null;
  serverSaleNumber: number | null;
  serverBusinessDate: string | null;
  serverTotalMillimes: Millimes | null;
  items: LocalSaleItem[];
};

export class LocalSaleError extends Error {}
/** The stock known on this device does not cover the sale: nothing was saved (Phase 14). */
export class StockShortageError extends LocalSaleError {}

/** Same limits as the cart (Phase 6) and record_sale; checked again before writing. */
export function checkPayload(payload: SalePayload): string | null {
  if (!payload.id) return 'Identifiant de vente manquant.';
  if (Number.isNaN(Date.parse(payload.sold_at))) return 'Date de vente invalide.';
  if (payload.items.length === 0) return 'Une vente doit contenir au moins un produit.';
  if (payload.items.length > MAX_LINES) return `Une vente ne peut pas dépasser ${MAX_LINES} produits différents.`;
  const ids = new Set<string>();
  for (const item of payload.items) {
    if (!item.id || !item.product_id) return 'Produit invalide.';
    if (ids.has(item.product_id)) return 'Un produit apparaît plusieurs fois dans la vente.';
    ids.add(item.product_id);
    const name = item.product_name.trim();
    if (name.length < 1 || name.length > 80) return 'Nom de produit invalide.';
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY) {
      return 'Quantité invalide (1 à 999).';
    }
    if (
      !Number.isSafeInteger(item.unit_price_millimes) ||
      item.unit_price_millimes <= 0 ||
      item.unit_price_millimes > MAX_PRICE_MILLIMES
    ) {
      return `Prix invalide pour « ${name} ».`;
    }
  }
  return null;
}

/** Refuses lines that need more than the known stock (last server copy minus what already waits here). */
async function checkStock(tx: SqlTx, ownerId: string, lines: readonly { productId: string; quantity: number }[]) {
  const stock = await loadStock(tx, ownerId);
  const shortage = stock && shortageMessage(lines, stock.items);
  if (shortage) throw new StockShortageError(shortage);
}

/**
 * Saves a confirmed sale on the device and puts it in the queue, in one
 * transaction: the sale and all its lines are written, or nothing is.
 * Tracked products must have enough stock on this device (Phase 14).
 */
export async function enqueueSale(
  db: SqlDb,
  input: { ownerId: string; deviceId: string; payload: SalePayload; now: Date },
): Promise<LocalSale> {
  const { ownerId, deviceId, payload, now } = input;
  const problem = checkPayload(payload);
  if (problem) throw new LocalSaleError(problem);
  const lines = payload.items.map((item, index) => ({
    ...item,
    product_name: item.product_name.trim(),
    lineNo: index + 1,
    subtotal: lineTotal(item.quantity, item.unit_price_millimes),
  }));
  const total = sumMillimes(lines.map((l) => l.subtotal));
  const itemCount = lines.reduce((n, l) => n + l.quantity, 0);
  const businessDate = toBusinessDate(new Date(payload.sold_at));

  await db.transaction(async (tx) => {
    const existing = await tx.first<{ id: string }>('SELECT id FROM local_sales WHERE id = ?', [payload.id]);
    if (existing) throw new LocalSaleError('Cette vente est déjà enregistrée sur cet appareil.');
    await checkStock(tx, ownerId, lines.map((l) => ({ productId: l.product_id, quantity: l.quantity })));
    const seq = await nextSeq(tx);
    await tx.run(
      `INSERT INTO local_sales (id, owner_id, device_id, seq, sold_at, business_date, total_millimes, item_count, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [payload.id, ownerId, deviceId, seq, payload.sold_at, businessDate, total, itemCount, now.toISOString()],
    );
    for (const l of lines) {
      await tx.run(
        `INSERT INTO local_sale_items (id, sale_id, line_no, product_id, product_name, unit_price_millimes, quantity, subtotal_millimes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [l.id, payload.id, l.lineNo, l.product_id, l.product_name, l.unit_price_millimes, l.quantity, l.subtotal],
      );
    }
  });
  const saved = await getLocalSale(db, payload.id);
  if (!saved) throw new LocalSaleError('La vente n’a pas pu être relue sur cet appareil.');
  return saved;
}

/** The payload sent to record_sale: exactly what was saved, with the same ids. */
export function payloadOf(sale: LocalSale): SalePayload & { device_id: string } {
  return {
    id: sale.id,
    sold_at: sale.soldAt,
    device_id: sale.deviceId,
    items: sale.items.map((i) => ({
      id: i.id,
      product_id: i.productId,
      product_name: i.productName,
      unit_price_millimes: i.unitPriceMillimes,
      quantity: i.quantity,
    })),
  };
}

type SaleRow = {
  id: string;
  owner_id: string;
  device_id: string;
  seq: number;
  sold_at: string;
  business_date: string;
  total_millimes: number;
  item_count: number;
  status: LocalSaleStatus;
  created_at: string;
  attempts: number;
  last_attempt_at: string | null;
  next_attempt_at: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  synced_at: string | null;
  server_sale_number: number | null;
  server_business_date: string | null;
  server_total_millimes: number | null;
};

type ItemRow = {
  id: string;
  sale_id: string;
  line_no: number;
  product_id: string;
  product_name: string;
  unit_price_millimes: number;
  quantity: number;
  subtotal_millimes: number;
};

function toSale(row: SaleRow, items: ItemRow[]): LocalSale {
  return {
    id: row.id,
    ownerId: row.owner_id,
    deviceId: row.device_id,
    seq: row.seq,
    soldAt: row.sold_at,
    businessDate: row.business_date,
    totalMillimes: row.total_millimes,
    itemCount: row.item_count,
    status: row.status,
    createdAt: row.created_at,
    attempts: row.attempts,
    lastAttemptAt: row.last_attempt_at,
    nextAttemptAt: row.next_attempt_at,
    lastErrorCode: row.last_error_code,
    lastErrorMessage: row.last_error_message,
    syncedAt: row.synced_at,
    serverSaleNumber: row.server_sale_number,
    serverBusinessDate: row.server_business_date,
    serverTotalMillimes: row.server_total_millimes,
    items: items
      .filter((i) => i.sale_id === row.id)
      .sort((a, b) => a.line_no - b.line_no)
      .map((i) => ({
        id: i.id,
        lineNo: i.line_no,
        productId: i.product_id,
        productName: i.product_name,
        unitPriceMillimes: i.unit_price_millimes,
        quantity: i.quantity,
        subtotalMillimes: i.subtotal_millimes,
      })),
  };
}

async function withItems(db: SqlDb | SqlTx, rows: SaleRow[]): Promise<LocalSale[]> {
  if (rows.length === 0) return [];
  const marks = rows.map(() => '?').join(', ');
  const items = await db.all<ItemRow>(
    `SELECT * FROM local_sale_items WHERE sale_id IN (${marks})`,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toSale(r, items));
}

export async function getLocalSale(db: SqlDb, id: string): Promise<LocalSale | null> {
  const row = await db.first<SaleRow>('SELECT * FROM local_sales WHERE id = ?', [id]);
  return row ? (await withItems(db, [row]))[0] : null;
}

/** The owner's sales still to send, oldest first (the order they were made). */
export async function salesToSync(db: SqlDb, ownerId: string): Promise<LocalSale[]> {
  const rows = await db.all<SaleRow>(
    "SELECT * FROM local_sales WHERE owner_id = ? AND status = 'pending' ORDER BY seq",
    [ownerId],
  );
  return withItems(db, rows);
}

/** Sales shown on the device: everything not yet on the server, plus recent synced ones. */
export async function listLocalSales(
  db: SqlDb,
  ownerId: string,
  options: { syncedSince?: Date } = {},
): Promise<LocalSale[]> {
  const rows = await db.all<SaleRow>(
    `SELECT * FROM local_sales WHERE owner_id = ? AND (status <> 'synced' OR synced_at >= ?) ORDER BY seq DESC`,
    [ownerId, (options.syncedSince ?? new Date(8.64e15)).toISOString()],
  );
  return withItems(db, rows);
}

export type QueueCounts = { pending: number; syncing: number; rejected: number; synced: number };

export async function queueCounts(db: SqlDb, ownerId: string): Promise<QueueCounts> {
  const rows = await db.all<{ status: LocalSaleStatus; n: number }>(
    'SELECT status, COUNT(*) AS n FROM local_sales WHERE owner_id = ? GROUP BY status',
    [ownerId],
  );
  const counts: QueueCounts = { pending: 0, syncing: 0, rejected: 0, synced: 0 };
  for (const r of rows) counts[r.status] = r.n;
  return counts;
}

/** A sale or movement left "syncing" by a crash or an app restart: its outcome is unknown, so it is sent again (same id). */
export async function resetInterrupted(db: SqlDb): Promise<number> {
  const sales = await db.run("UPDATE local_sales SET status = 'pending' WHERE status = 'syncing'");
  const movements = await db.run("UPDATE local_stock_movements SET status = 'pending' WHERE status = 'syncing'");
  return sales.changes + movements.changes;
}

export async function markSyncing(db: SqlDb, id: string, now: Date): Promise<void> {
  await db.run(
    "UPDATE local_sales SET status = 'syncing', attempts = attempts + 1, last_attempt_at = ? WHERE id = ? AND status = 'pending'",
    [now.toISOString(), id],
  );
}

export async function markSynced(
  db: SqlDb,
  id: string,
  server: { sale_number: number; business_date: string; total_millimes: number },
  now: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE local_sales SET status = 'synced', synced_at = ?, synced_order = ?, next_attempt_at = NULL, last_error_code = NULL,
         last_error_message = NULL, server_sale_number = ?, server_business_date = ?, server_total_millimes = ?
       WHERE id = ?`,
      [now.toISOString(), await nextOrder(tx), server.sale_number, server.business_date, server.total_millimes, id],
    );
  });
}

export async function markRetry(
  db: SqlDb,
  id: string,
  error: { code: string; message: string },
  nextAttemptAt: Date | null,
): Promise<void> {
  await db.run(
    "UPDATE local_sales SET status = 'pending', last_error_code = ?, last_error_message = ?, next_attempt_at = ? WHERE id = ? AND status <> 'synced'",
    [error.code, error.message, nextAttemptAt ? nextAttemptAt.toISOString() : null, id],
  );
}

/** The server refused the sale: kept as it is, with the reason, and never sent again automatically. */
export async function markRejected(db: SqlDb, id: string, error: { code: string; message: string }): Promise<void> {
  await db.run(
    "UPDATE local_sales SET status = 'rejected', last_error_code = ?, last_error_message = ?, next_attempt_at = NULL WHERE id = ? AND status <> 'synced'",
    [error.code, error.message, id],
  );
}

/**
 * Puts a sale refused for lack of stock back in the queue, with the same id,
 * after the owner corrected the stock. It goes last: the stock entry that
 * makes it possible is sent before it. Other refusals (closed day, invalid
 * data) are never sent again.
 */
export async function requeueSale(db: SqlDb, ownerId: string, id: string): Promise<void> {
  const sale = await getLocalSale(db, id);
  if (!sale || sale.ownerId !== ownerId || sale.status !== 'rejected' || sale.lastErrorCode !== STOCK_INSUFFICIENT) {
    throw new LocalSaleError('Cette vente ne peut pas être renvoyée.');
  }
  await db.transaction(async (tx) => {
    await checkStock(tx, ownerId, sale.items);
    await tx.run(
      `UPDATE local_sales SET status = 'pending', seq = ?, attempts = 0, next_attempt_at = NULL, last_error_code = NULL, last_error_message = NULL
       WHERE id = ? AND status = 'rejected'`,
      [await nextSeq(tx), id],
    );
  });
}

/** Removes synchronised sales and movements older than `before` (they are on the server). Pending and rejected ones are never removed. */
export async function pruneSynced(db: SqlDb, before: Date): Promise<number> {
  const at = [before.toISOString()];
  const sales = await db.run("DELETE FROM local_sales WHERE status = 'synced' AND synced_at < ?", at);
  const movements = await db.run("DELETE FROM local_stock_movements WHERE status = 'synced' AND synced_at < ?", at);
  return sales.changes + movements.changes;
}
