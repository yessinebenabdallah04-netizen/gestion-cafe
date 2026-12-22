/**
 * Supabase access for the stock. Clients only read product_stock and
 * stock_movements (owner's rows, RLS); quantities change through the server
 * functions, which check the stock and write the movement in one transaction.
 */
import type { BusinessDate } from '@/lib/dates';
import type { Millimes } from '@/lib/money';
import { requireSupabase } from '@/lib/supabase';
import type { Milli, ProductStock, StockMovement, StockUnit } from '@/types/models';

import type { ManualMovementType, SettingsValues } from './validation';

const STOCK_COLUMNS = 'product_id, tracking, unit, quantity_milli, min_milli, per_sale_milli, purchase_price_millimes';
const MOVEMENT_COLUMNS =
  'id, seq, product_id, product_name_snapshot, type, unit, quantity_milli, before_milli, after_milli, reason, sale_id, created_by, occurred_at, created_at';

export const MOVEMENTS_PAGE_SIZE = 50;

/** React Native sets no limit of its own: without this, a stalled connection would never answer. */
export const STOCK_TIMEOUT_MS = 10_000;

/** Reported like a lost connection (isNetworkError). */
class StockTimeoutError extends Error {
  name = 'AbortError';
}

/** Runs a request, and gives up (cancelling it) after STOCK_TIMEOUT_MS. */
async function limited<T>(request: (signal: AbortSignal) => PromiseLike<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new StockTimeoutError('Délai dépassé'));
      controller.abort();
    }, STOCK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([request(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Stock row with the product's current name. */
export type StockRow = ProductStock & { name: string; is_active: boolean };

export async function fetchStock(): Promise<StockRow[]> {
  const { data, error } = await limited((signal) =>
    requireSupabase().from('product_stock').select(`${STOCK_COLUMNS}, products(name, is_active)`).abortSignal(signal),
  );
  if (error) throw error;
  type Embedded = ProductStock & { products: { name: string; is_active: boolean } };
  return (data as unknown as Embedded[]).map(({ products, ...row }) => ({ ...row, ...products }));
}

/** Starts or updates the tracking of a product. `id` makes a retry harmless. */
export async function saveStockSettings(id: string, productId: string, values: SettingsValues): Promise<void> {
  const { error } = await limited((signal) =>
    requireSupabase()
      .rpc('configure_stock', { p: { id, product_id: productId, tracking: true, ...values } })
      .abortSignal(signal),
  );
  if (error) throw error;
}

/** Pauses the tracking: settings, quantity and history are kept. */
export async function stopTracking(id: string, productId: string): Promise<void> {
  const { error } = await limited((signal) =>
    requireSupabase().rpc('configure_stock', { p: { id, product_id: productId, tracking: false } }).abortSignal(signal),
  );
  if (error) throw error;
}

export type MovementPayload = {
  id: string;
  product_id: string;
  type: ManualMovementType;
  unit: StockUnit;
  /** Added or removed quantity; for a correction, the counted quantity. */
  quantity_milli: Milli;
  /** Correction only: the stock the owner saw when counting. */
  expected_milli: Milli | null;
  reason: string | null;
  occurred_at: string;
  device_id: string;
  /** Purchase (Phase 15.1), sent only when it was typed: at most one of the two costs. */
  unit_cost_millimes?: Millimes;
  total_cost_millimes?: Millimes;
  purchase_date?: BusinessDate;
  reference?: string;
};

/** Called by the synchronisation engine, which has its own time limit (sync.ts). */
export async function recordMovement(payload: MovementPayload): Promise<StockMovement> {
  const { data, error } = await requireSupabase().rpc('record_stock_movement', { p: payload });
  if (error) throw error;
  return data as StockMovement;
}

/** The journal, latest first, one page at a time. */
export async function fetchMovements(
  productId: string | null,
  before: number | null = null,
  limit = MOVEMENTS_PAGE_SIZE,
): Promise<StockMovement[]> {
  const { data, error } = await limited((signal) => {
    let query = requireSupabase().from('stock_movements').select(MOVEMENT_COLUMNS);
    if (productId) query = query.eq('product_id', productId);
    if (before !== null) query = query.lt('seq', before);
    return query.order('seq', { ascending: false }).limit(limit).abortSignal(signal);
  });
  if (error) throw error;
  return data as StockMovement[];
}

export type Consumption = { product_id: string; product_name: string; unit: StockUnit; consumed_milli: Milli };

/** Stock used by the validated sales of a period (business dates included). */
export async function fetchConsumption(from: BusinessDate, to: BusinessDate): Promise<Consumption[]> {
  const { data, error } = await limited((signal) =>
    requireSupabase().rpc('stock_consumption', { p_from: from, p_to: to }).abortSignal(signal),
  );
  if (error) throw error;
  return data as Consumption[];
}
