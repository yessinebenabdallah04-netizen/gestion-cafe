/**
 * Stock on the device (Phase 14): a copy of the server's stock, and the
 * movements recorded here. Movements and sales share one order (`seq`), so
 * they reach the server in the order they were made. No React here.
 *
 * The stock shown is always "last server copy + operations not in that copy":
 * nothing is written back into the copy, so it can never drift.
 */
import { toBusinessDate } from '@/lib/dates';
import type { MovementPayload, StockRow } from '@/lib/stock/api';
import { isStockUnit } from '@/lib/stock/quantity';
import { applyOperations, type StockItem, type StockOperation } from '@/lib/stock/stock';
import { purchaseError, type ManualMovementType, type MovementValues, type Purchase } from '@/lib/stock/validation';
import type { Milli, StockUnit } from '@/types/models';

import type { SqlDb, SqlTx } from './sqlDb';

export class LocalMovementError extends Error {}

/** Next position in the queue shared by sales and stock movements. */
export async function nextSeq(tx: SqlTx): Promise<number> {
  const row = await tx.first<{ n: number }>(
    `SELECT MAX((SELECT COALESCE(MAX(seq), 0) FROM local_sales), (SELECT COALESCE(MAX(seq), 0) FROM local_stock_movements)) + 1 AS n`,
  );
  return row?.n ?? 1;
}

/**
 * Next value of this device's event counter: the start of a stock download, or
 * the server's confirmation of an operation. It tells which came first without
 * the device clock, which can be wrong or be changed at any time.
 */
export async function nextOrder(tx: SqlTx): Promise<number> {
  await tx.run(
    `INSERT INTO meta (key, value) VALUES ('stock_order', '1')
     ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)`,
  );
  const row = await tx.first<{ value: string }>("SELECT value FROM meta WHERE key = 'stock_order'");
  return Number(row?.value);
}

// ---- copy of the server's stock ------------------------------------------------------

/** To call before requesting the stock; the result goes to saveStock. */
export function beginStockDownload(db: SqlDb): Promise<number> {
  return db.transaction(nextOrder);
}

/**
 * Replaces the owner's stock copy with the answer to the download started at
 * `order`. The answer is ignored when a later download is already stored, or
 * when an operation of this device was confirmed meanwhile: nobody can tell
 * whether the answer includes it. The previous copy plus that operation stays
 * right, and each confirmation is followed by a new download.
 */
export async function saveStock(db: SqlDb, ownerId: string, rows: readonly StockRow[], order: number, now: Date): Promise<void> {
  for (const r of rows) {
    const numbers = [r.quantity_milli, r.min_milli, r.per_sale_milli, r.purchase_price_millimes ?? 0];
    if (!r.product_id || !r.name || !isStockUnit(r.unit) || !numbers.every((n) => Number.isSafeInteger(n) && n >= 0)) {
      throw new LocalMovementError('Stock invalide');
    }
  }
  await db.transaction(async (tx) => {
    const later = await tx.first(
      `SELECT 1 FROM stock_cache_info WHERE owner_id = ? AND request_order > ?
       UNION ALL SELECT 1 FROM local_sales WHERE owner_id = ? AND synced_order > ?
       UNION ALL SELECT 1 FROM local_stock_movements WHERE owner_id = ? AND synced_order > ?`,
      [ownerId, order, ownerId, order, ownerId, order],
    );
    if (later) return;
    await tx.run('DELETE FROM cached_stock WHERE owner_id = ?', [ownerId]);
    for (const r of rows) {
      await tx.run(
        `INSERT INTO cached_stock (owner_id, product_id, name, is_active, tracking, unit, quantity_milli, min_milli, per_sale_milli, purchase_price_millimes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [ownerId, r.product_id, r.name, r.is_active ? 1 : 0, r.tracking ? 1 : 0, r.unit, r.quantity_milli, r.min_milli, r.per_sale_milli, r.purchase_price_millimes],
      );
    }
    await tx.run(
      `INSERT INTO stock_cache_info (owner_id, requested_at, request_order) VALUES (?, ?, ?)
       ON CONFLICT (owner_id) DO UPDATE SET requested_at = excluded.requested_at, request_order = excluded.request_order`,
      [ownerId, now.toISOString(), order],
    );
  });
}

export type LocalStock = { items: StockItem[]; updatedAt: string };

/** The owner's stock with this device's waiting operations applied, or null if it was never downloaded. */
export async function loadStock(db: SqlTx, ownerId: string): Promise<LocalStock | null> {
  const info = await db.first<{ requested_at: string; request_order: number }>(
    'SELECT requested_at, request_order FROM stock_cache_info WHERE owner_id = ?',
    [ownerId],
  );
  if (!info) return null;
  const rows = await db.all<{
    product_id: string;
    name: string;
    is_active: number;
    tracking: number;
    unit: StockUnit;
    quantity_milli: number;
    min_milli: number;
    per_sale_milli: number;
    purchase_price_millimes: number | null;
  }>('SELECT * FROM cached_stock WHERE owner_id = ? ORDER BY name', [ownerId]);
  const items = rows.map(
    (r): StockItem => ({
      productId: r.product_id,
      name: r.name,
      active: r.is_active === 1,
      tracking: r.tracking === 1,
      unit: r.unit,
      quantityMilli: r.quantity_milli,
      serverMilli: r.quantity_milli,
      minMilli: r.min_milli,
      perSaleMilli: r.per_sale_milli,
      purchasePriceMillimes: r.purchase_price_millimes,
    }),
  );

  // Not in the copy: still waiting, or confirmed by the server after the copy was requested.
  const waiting = `owner_id = ? AND (status IN ('pending', 'syncing') OR (status = 'synced' AND synced_order > ?))`;
  const lines = await db.all<{ seq: number; product_id: string; quantity: number }>(
    `SELECT s.seq, i.product_id, i.quantity FROM local_sales s JOIN local_sale_items i ON i.sale_id = s.id WHERE ${waiting}`,
    [ownerId, info.request_order],
  );
  const movements = await db.all<{ seq: number; type: ManualMovementType; product_id: string; quantity_milli: number }>(
    `SELECT seq, type, product_id, quantity_milli FROM local_stock_movements WHERE ${waiting}`,
    [ownerId, info.request_order],
  );
  const operations: { seq: number; op: StockOperation }[] = [
    ...lines.map((l) => ({
      seq: l.seq,
      op: { kind: 'sale' as const, lines: [{ productId: l.product_id, quantity: l.quantity }] },
    })),
    ...movements.map((m) => ({ seq: m.seq, op: { kind: m.type, productId: m.product_id, quantityMilli: m.quantity_milli } })),
  ];
  operations.sort((a, b) => a.seq - b.seq);
  return { items: applyOperations(items, operations.map((o) => o.op)), updatedAt: info.requested_at };
}

// ---- movements recorded on this device ------------------------------------------------

/** dismissed: refused by the server, then set aside by the owner (kept, never sent, never counted). */
export type LocalMovementStatus = 'pending' | 'syncing' | 'synced' | 'rejected' | 'dismissed';

export type LocalMovement = {
  id: string;
  ownerId: string;
  deviceId: string;
  seq: number;
  productId: string;
  productName: string;
  type: ManualMovementType;
  unit: StockUnit;
  quantityMilli: Milli;
  expectedMilli: Milli | null;
  reason: string | null;
  purchase: Purchase | null;
  occurredAt: string;
  status: LocalMovementStatus;
  attempts: number;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  syncedAt: string | null;
};

type MovementRow = {
  id: string;
  owner_id: string;
  device_id: string;
  seq: number;
  product_id: string;
  product_name: string;
  /** A loss is stored as an exit with is_loss = 1. */
  type: Exclude<ManualMovementType, 'loss'>;
  is_loss: number;
  unit: StockUnit;
  quantity_milli: number;
  expected_milli: number | null;
  reason: string | null;
  unit_cost_millimes: number | null;
  total_cost_millimes: number | null;
  purchase_date: string | null;
  purchase_reference: string | null;
  supplier: string | null;
  occurred_at: string;
  status: LocalMovementStatus;
  attempts: number;
  last_attempt_at: string | null;
  next_attempt_at: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  synced_at: string | null;
};

function toPurchase(r: MovementRow): Purchase | null {
  const cost =
    r.unit_cost_millimes !== null
      ? { unitMillimes: r.unit_cost_millimes }
      : r.total_cost_millimes !== null
        ? { totalMillimes: r.total_cost_millimes }
        : null;
  if (!cost && r.purchase_date === null && r.purchase_reference === null && r.supplier === null) return null;
  return { cost, date: r.purchase_date, reference: r.purchase_reference, supplier: r.supplier };
}

function toMovement(r: MovementRow): LocalMovement {
  return {
    id: r.id,
    ownerId: r.owner_id,
    deviceId: r.device_id,
    seq: r.seq,
    productId: r.product_id,
    productName: r.product_name,
    type: r.is_loss ? 'loss' : r.type,
    unit: r.unit,
    quantityMilli: r.quantity_milli,
    expectedMilli: r.expected_milli,
    reason: r.reason,
    purchase: toPurchase(r),
    occurredAt: r.occurred_at,
    status: r.status,
    attempts: r.attempts,
    lastAttemptAt: r.last_attempt_at,
    nextAttemptAt: r.next_attempt_at,
    lastErrorCode: r.last_error_code,
    lastErrorMessage: r.last_error_message,
    syncedAt: r.synced_at,
  };
}

/**
 * Saves a movement on the device and queues it, in one transaction, after
 * checking it against the stock known here. `seen` is the unit and quantity on
 * screen: if they changed while the owner was typing, nothing is saved.
 */
export async function enqueueMovement(
  db: SqlDb,
  input: {
    id: string;
    ownerId: string;
    deviceId: string;
    productId: string;
    values: MovementValues;
    seen: { unit: StockUnit; quantityMilli: Milli };
    now: Date;
  },
): Promise<LocalMovement> {
  const { id, ownerId, deviceId, productId, values, seen, now } = input;
  const { type, quantityMilli, reason, purchase } = values;
  if (!Number.isSafeInteger(quantityMilli) || quantityMilli < 0 || (quantityMilli === 0 && type !== 'correction')) {
    throw new LocalMovementError('Quantité invalide.');
  }
  if (purchase) {
    const problem = type === 'entry' ? purchaseError(purchase, quantityMilli, toBusinessDate(now)) : 'Seule une entrée de stock peut porter un achat.';
    if (problem) throw new LocalMovementError(problem);
  }
  const cost = purchase?.cost ?? null;
  await db.transaction(async (tx) => {
    const item = (await loadStock(tx, ownerId))?.items.find((i) => i.productId === productId);
    if (!item?.tracking) throw new LocalMovementError('Le stock de ce produit n’est pas suivi.');
    if (item.unit !== seen.unit || (type === 'correction' && item.quantityMilli !== seen.quantityMilli)) {
      throw new LocalMovementError('Le stock a changé pendant la saisie. Vérifiez la quantité affichée puis recommencez.');
    }
    if ((type === 'exit' || type === 'loss') && quantityMilli > item.quantityMilli) {
      throw new LocalMovementError(type === 'loss' ? 'Stock insuffisant pour cette perte.' : 'Stock insuffisant pour cette sortie.');
    }
    await tx.run(
      `INSERT INTO local_stock_movements (id, owner_id, device_id, seq, product_id, product_name, type, unit, quantity_milli, expected_milli, reason, occurred_at, status,
         unit_cost_millimes, total_cost_millimes, purchase_date, purchase_reference, supplier, is_loss)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
      [
        id, ownerId, deviceId, await nextSeq(tx), productId, item.name, type === 'loss' ? 'exit' : type, item.unit, quantityMilli,
        type === 'correction' ? item.quantityMilli : null, reason, now.toISOString(),
        cost && 'unitMillimes' in cost ? cost.unitMillimes : null,
        cost && 'totalMillimes' in cost ? cost.totalMillimes : null,
        purchase?.date ?? null, purchase?.reference?.trim() ?? null, purchase?.supplier?.trim() ?? null, type === 'loss' ? 1 : 0,
      ],
    );
  });
  const saved = await getLocalMovement(db, id);
  if (!saved) throw new LocalMovementError('Le mouvement n’a pas pu être relu sur cet appareil.');
  return saved;
}

/** Exactly what was saved, with the same id at every attempt. */
export function movementPayload(m: LocalMovement): MovementPayload {
  const cost = m.purchase?.cost;
  return {
    id: m.id,
    product_id: m.productId,
    type: m.type,
    unit: m.unit,
    quantity_milli: m.quantityMilli,
    expected_milli: m.expectedMilli,
    reason: m.reason,
    occurred_at: m.occurredAt,
    device_id: m.deviceId,
    // Absent = unknown: a missing cost is never sent as zero.
    ...(cost && ('unitMillimes' in cost ? { unit_cost_millimes: cost.unitMillimes } : { total_cost_millimes: cost.totalMillimes })),
    ...(m.purchase?.date && { purchase_date: m.purchase.date }),
    ...(m.purchase?.reference && { reference: m.purchase.reference }),
    ...(m.purchase?.supplier && { supplier: m.purchase.supplier }),
  };
}

export async function getLocalMovement(db: SqlDb, id: string): Promise<LocalMovement | null> {
  const row = await db.first<MovementRow>('SELECT * FROM local_stock_movements WHERE id = ?', [id]);
  return row ? toMovement(row) : null;
}

export async function movementsToSync(db: SqlDb, ownerId: string): Promise<LocalMovement[]> {
  const rows = await db.all<MovementRow>(
    "SELECT * FROM local_stock_movements WHERE owner_id = ? AND status = 'pending' ORDER BY seq",
    [ownerId],
  );
  return rows.map(toMovement);
}

/** Movements not yet on the server, plus those synchronised since `syncedSince`; dismissed ones are left out. */
export async function listLocalMovements(db: SqlDb, ownerId: string, syncedSince: Date): Promise<LocalMovement[]> {
  const rows = await db.all<MovementRow>(
    `SELECT * FROM local_stock_movements WHERE owner_id = ? AND (status IN ('pending', 'syncing', 'rejected') OR (status = 'synced' AND synced_at >= ?))
     ORDER BY seq DESC`,
    [ownerId, syncedSince.toISOString()],
  );
  return rows.map(toMovement);
}

export async function markMovementSyncing(db: SqlDb, id: string, now: Date): Promise<void> {
  await db.run(
    "UPDATE local_stock_movements SET status = 'syncing', attempts = attempts + 1, last_attempt_at = ? WHERE id = ? AND status = 'pending'",
    [now.toISOString(), id],
  );
}

export async function markMovementSynced(db: SqlDb, id: string, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE local_stock_movements SET status = 'synced', synced_at = ?, synced_order = ?, next_attempt_at = NULL, last_error_code = NULL,
         last_error_message = NULL
       WHERE id = ?`,
      [now.toISOString(), await nextOrder(tx), id],
    );
  });
}

/** Retry later (`rejected` false), or refused by the server and kept with its reason. */
export async function markMovementFailed(
  db: SqlDb,
  id: string,
  error: { code: string; message: string },
  outcome: { rejected: boolean; nextAttemptAt: Date | null },
): Promise<void> {
  await db.run(
    "UPDATE local_stock_movements SET status = ?, last_error_code = ?, last_error_message = ?, next_attempt_at = ? WHERE id = ? AND status <> 'synced'",
    [outcome.rejected ? 'rejected' : 'pending', error.code, error.message, outcome.nextAttemptAt?.toISOString() ?? null, id],
  );
}

/** The owner sets a refused movement aside: it stays in the local database but asks for nothing more. */
export async function dismissMovement(db: SqlDb, id: string): Promise<void> {
  await db.run("UPDATE local_stock_movements SET status = 'dismissed' WHERE id = ? AND status = 'rejected'", [id]);
}
