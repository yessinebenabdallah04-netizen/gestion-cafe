/**
 * Stock rules shared by the screens, the offline queue and the notifications.
 * Pure functions. The server applies the same rules and always has the last
 * word (supabase/migrations/20261221120000_stock_management.sql).
 */
import { sumMillimes, type Millimes } from '@/lib/money';
import type { Milli, StockUnit } from '@/types/models';

import { formatQuantity, stockValue } from './quantity';

/** Stock of one product as this device knows it. */
export type StockItem = {
  productId: string;
  name: string;
  /** Product still offered for sale. */
  active: boolean;
  tracking: boolean;
  unit: StockUnit;
  /** Last quantity received from the server, with this device's waiting operations applied. */
  quantityMilli: Milli;
  /** Last quantity received from the server. */
  serverMilli: Milli;
  minMilli: Milli;
  perSaleMilli: Milli;
  purchasePriceMillimes: Millimes | null;
};

// ---- status --------------------------------------------------------------------

export type StockStatus = 'available' | 'low' | 'out';

export const STATUS_LABELS: Record<StockStatus, string> = {
  available: 'Disponible',
  low: 'Stock faible',
  out: 'Rupture de stock',
};

/** Out: not enough left for one more sale. Low: at or under the minimum. */
export function stockStatus(item: Pick<StockItem, 'quantityMilli' | 'minMilli' | 'perSaleMilli'>): StockStatus {
  if (item.quantityMilli < item.perSaleMilli) return 'out';
  return item.quantityMilli <= item.minMilli ? 'low' : 'available';
}

const RANK: Record<StockStatus, number> = { out: 0, low: 1, available: 2 };

/** Tracked products to restock: out first, then low; deactivated products are left out. */
export function needsAttention(items: readonly StockItem[]): StockItem[] {
  return items
    .filter((i) => i.tracking && i.active && stockStatus(i) !== 'available')
    .sort((a, b) => RANK[stockStatus(a)] - RANK[stockStatus(b)] || a.name.localeCompare(b.name, 'fr'));
}

// ---- figures -------------------------------------------------------------------

export type StockSummary = {
  tracked: number;
  low: number;
  out: number;
  /** Quantity × purchase price of the tracked products whose purchase price is known. */
  valueMillimes: Millimes;
  withoutPrice: number;
};

export function summarizeStock(items: readonly StockItem[]): StockSummary {
  const tracked = items.filter((i) => i.tracking);
  const alerts = needsAttention(items);
  const priced = tracked.filter((i) => i.purchasePriceMillimes !== null);
  return {
    tracked: tracked.length,
    low: alerts.filter((i) => stockStatus(i) === 'low').length,
    out: alerts.filter((i) => stockStatus(i) === 'out').length,
    valueMillimes: sumMillimes(priced.map((i) => stockValue(i.quantityMilli, i.purchasePriceMillimes ?? 0))),
    withoutPrice: tracked.length - priced.length,
  };
}

// ---- operations waiting on this device --------------------------------------------

export type StockOperation =
  | { kind: 'sale'; lines: readonly { productId: string; quantity: number }[] }
  | { kind: 'entry' | 'exit' | 'correction'; productId: string; quantityMilli: Milli };

/**
 * The stock once the operations waiting on this device (in their order) are
 * applied to the last server quantities. Never below zero: the server would
 * refuse the operation instead.
 */
export function applyOperations(items: readonly StockItem[], operations: readonly StockOperation[]): StockItem[] {
  const byId = new Map(items.map((i) => [i.productId, { ...i, quantityMilli: i.serverMilli }]));
  const change = (productId: string, next: (item: StockItem) => Milli) => {
    const item = byId.get(productId);
    if (item?.tracking) item.quantityMilli = Math.max(0, next(item));
  };
  for (const op of operations) {
    if (op.kind === 'sale') {
      for (const line of op.lines) change(line.productId, (i) => i.quantityMilli - line.quantity * i.perSaleMilli);
    } else if (op.kind === 'correction') change(op.productId, () => op.quantityMilli);
    else change(op.productId, (i) => i.quantityMilli + (op.kind === 'entry' ? op.quantityMilli : -op.quantityMilli));
  }
  return [...byId.values()];
}

// ---- sale check ----------------------------------------------------------------

/** How many units can still be sold; null when the product is not tracked. */
export function sellableQuantity(item: StockItem | undefined): number | null {
  return item?.tracking ? Math.floor(item.quantityMilli / item.perSaleMilli) : null;
}

/**
 * French explanation when a sale needs more than the known stock, or null.
 * Untracked products, and products this device has no stock copy for, are not
 * limited here (the server checks every sale again).
 */
export function shortageMessage(
  lines: readonly { productId: string; quantity: number }[],
  items: readonly StockItem[],
): string | null {
  const byId = new Map(items.map((i) => [i.productId, i]));
  const short = lines.flatMap((line) => {
    const item = byId.get(line.productId);
    if (!item?.tracking || line.quantity * item.perSaleMilli <= item.quantityMilli) return [];
    return [
      `« ${item.name} » (disponible : ${formatQuantity(item.quantityMilli, item.unit)}, nécessaire : ${formatQuantity(line.quantity * item.perSaleMilli, item.unit)})`,
    ];
  });
  return short.length > 0 ? `Stock insuffisant : ${short.join(', ')}.` : null;
}

// ---- alerts already announced --------------------------------------------------------

export type AlertStates = Record<string, 'low' | 'out'>;

export function alertStates(items: readonly StockItem[]): AlertStates {
  return Object.fromEntries(needsAttention(items).map((i) => [i.productId, stockStatus(i) as 'low' | 'out']));
}

/**
 * Alerts to announce: a product that became low, or ran out. An unchanged
 * condition, or an out-of-stock product partly restocked, is not announced.
 */
export function newAlerts(previous: AlertStates, current: AlertStates): { low: number; out: number } {
  let low = 0;
  let out = 0;
  for (const [id, state] of Object.entries(current)) {
    if (state === previous[id]) continue;
    if (state === 'out') out++;
    else if (previous[id] === undefined) low++;
  }
  return { low, out };
}
