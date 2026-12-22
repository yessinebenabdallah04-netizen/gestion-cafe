/**
 * Stock reports of the server (Phase 15): value by product, purchases, journal
 * with costs. Reads, plus the three corrections decided on the server from its
 * latest quantities (they need a connection). A null cost is unknown, never zero.
 */
import type { BusinessDate } from '@/lib/dates';
import type { Millimes } from '@/lib/money';
import { int, list, obj, ReportFormatError, text } from '@/lib/stats/report';
import { requireSupabase } from '@/lib/supabase';
import type { Milli, StockLot, StockMovementType, StockUnit } from '@/types/models';

import { limited, type MovementPayload } from './api';
import { isStockUnit } from './quantity';

export const REPORT_PAGE_SIZE = 50;

// ---- reading JSON ----------------------------------------------------------------

function unitOf(value: unknown, what: string): StockUnit {
  if (!isStockUnit(value)) throw new ReportFormatError(`${what} invalide`);
  return value;
}
const textOrNull = (value: unknown, what: string) => (value === null || value === undefined ? null : text(value, what));
const intOrNull = (value: unknown, what: string) => (value === null || value === undefined ? null : int(value, what));
function signed(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new ReportFormatError(`${what} invalide`);
  return value;
}

async function call(name: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await limited((signal) => requireSupabase().rpc(name, args).abortSignal(signal));
  if (error) throw error;
  return data;
}

// ---- stock by product ---------------------------------------------------------------

export type StockReportRow = {
  productId: string;
  name: string;
  categoryId: string;
  categoryName: string;
  active: boolean;
  tracking: boolean;
  /** Null when the product was never tracked. */
  unit: StockUnit | null;
  quantityMilli: Milli;
  /** Remaining purchase cost of the lots whose cost is known. */
  value: Millimes;
  /** Part of the stock whose cost is unknown. */
  unknownMilli: Milli;
  lastType: StockMovementType | null;
  lastAt: string | null;
  /** Quantity, lots and journal agree. */
  consistent: boolean;
};

export function parseStockReport(raw: unknown): StockReportRow[] {
  return list(raw, 'stock').map((value) => {
    const r = obj(value, 'produit');
    return {
      productId: text(r.product_id, 'produit'),
      name: text(r.name, 'nom'),
      categoryId: text(r.category_id, 'catégorie'),
      categoryName: text(r.category_name, 'catégorie'),
      active: r.active === true,
      tracking: r.tracking === true,
      unit: r.unit === null ? null : unitOf(r.unit, 'unité'),
      quantityMilli: intOrNull(r.quantity_milli, 'quantité') ?? 0,
      value: int(r.value, 'valeur'),
      unknownMilli: int(r.unknown_milli, 'quantité sans coût'),
      lastType: textOrNull(r.last_type, 'mouvement') as StockMovementType | null,
      lastAt: textOrNull(r.last_at, 'mouvement'),
      consistent: r.consistent === true,
    };
  });
}

export async function fetchStockReport(): Promise<StockReportRow[]> {
  return parseStockReport(await call('stock_report'));
}

// ---- purchases ------------------------------------------------------------------------

export type PurchaseStatus = 'in_stock' | 'partly_used' | 'used' | 'partly_cancelled' | 'cancelled' | 'archived';

export const PURCHASE_STATUS_LABELS: Record<PurchaseStatus, string> = {
  in_stock: 'En stock',
  partly_used: 'Entamé',
  used: 'Épuisé',
  partly_cancelled: 'Annulé en partie',
  cancelled: 'Annulé',
  archived: 'Archivé',
};

export type PurchaseRow = {
  id: string;
  seq: number;
  productId: string;
  productName: string;
  categoryName: string;
  unit: StockUnit;
  /** Purchase date, or day of the entry when it was not given. */
  day: BusinessDate;
  purchaseDate: BusinessDate | null;
  occurredAt: string;
  supplier: string | null;
  reference: string | null;
  note: string | null;
  quantityMilli: Milli;
  /** As typed with the purchase. */
  unitCost: Millimes | null;
  totalCost: Millimes | null;
  remainingMilli: Milli;
  cancelledMilli: Milli;
  /** What the purchase counts for: corrections included, cancelled part deducted. */
  netCost: Millimes;
  unknownMilli: Milli;
  costCorrected: boolean;
  status: PurchaseStatus;
};

export type PurchasesPage = { count: number; cancelledCount: number; cost: Millimes; unknownCount: number; rows: PurchaseRow[] };

export function parsePurchases(raw: unknown): PurchasesPage {
  const o = obj(raw, 'achats');
  return {
    count: int(o.count, 'nombre'),
    cancelledCount: int(o.cancelled_count, 'nombre'),
    cost: int(o.cost, 'coût'),
    unknownCount: int(o.unknown_count, 'nombre'),
    rows: list(o.rows, 'achats').map((value) => {
      const r = obj(value, 'achat');
      const status = text(r.status, 'statut');
      if (!Object.hasOwn(PURCHASE_STATUS_LABELS, status)) throw new ReportFormatError('statut invalide');
      return {
        id: text(r.id, 'achat'),
        seq: int(r.seq, 'achat'),
        productId: text(r.product_id, 'produit'),
        productName: text(r.product_name, 'produit'),
        categoryName: text(r.category_name, 'catégorie'),
        unit: unitOf(r.unit, 'unité'),
        day: text(r.day, 'date'),
        purchaseDate: textOrNull(r.purchase_date, 'date'),
        occurredAt: text(r.occurred_at, 'date'),
        supplier: textOrNull(r.supplier, 'fournisseur'),
        reference: textOrNull(r.reference, 'référence'),
        note: textOrNull(r.note, 'remarque'),
        quantityMilli: int(r.quantity_milli, 'quantité'),
        unitCost: intOrNull(r.unit_cost_millimes, 'prix'),
        totalCost: intOrNull(r.total_cost_millimes, 'prix'),
        remainingMilli: int(r.remaining_milli, 'quantité'),
        cancelledMilli: int(r.cancelled_milli, 'quantité'),
        netCost: int(r.net_cost_millimes, 'coût'),
        unknownMilli: int(r.unknown_milli, 'quantité'),
        costCorrected: r.cost_corrected === true,
        status: status as PurchaseStatus,
      };
    }),
  };
}

export type PurchaseFilters = { from: BusinessDate | null; to: BusinessDate | null; productId: string | null; search: string };

export async function fetchPurchases(filters: PurchaseFilters, after: PurchaseRow | null = null): Promise<PurchasesPage> {
  return parsePurchases(
    await call('purchases_report', {
      p: {
        from: filters.from,
        to: filters.to,
        product_id: filters.productId,
        search: filters.search.trim() || null,
        ...(after && { before_day: after.day, before_seq: after.seq }),
        limit: REPORT_PAGE_SIZE,
      },
    }),
  );
}

export type CancelPayload = { id: string; purchase_id: string; remaining_milli: Milli; reason: string | null };

/** Takes back what remains of a purchase. `id` makes a retry harmless. */
export async function cancelPurchase(payload: CancelPayload): Promise<void> {
  await call('cancel_purchase', { p: payload });
}

/** Replaces a purchase nobody has used yet: cancelled and entered again in one transaction. */
export async function replacePurchase(cancel: CancelPayload, entry: Omit<MovementPayload, 'device_id'>): Promise<void> {
  await call('replace_purchase', { p: { cancel, entry } });
}

// ---- lots --------------------------------------------------------------------------------

export type OpenLot = Pick<
  StockLot,
  'id' | 'seq' | 'fifo_seq' | 'stock_date' | 'purchase_date' | 'source' | 'unit' | 'remaining_milli' | 'received_milli' | 'unit_cost_millimes' | 'remaining_cost_millimes' | 'reference'
>;

/** Lots that still hold stock, in the order the sales will use them. */
export async function fetchOpenLots(productId: string): Promise<OpenLot[]> {
  const { data, error } = await limited((signal) =>
    requireSupabase()
      .from('stock_lots')
      .select('id, seq, fifo_seq, stock_date, purchase_date, source, unit, remaining_milli, received_milli, unit_cost_millimes, remaining_cost_millimes, reference')
      .eq('product_id', productId)
      .gt('remaining_milli', 0)
      .order('stock_date')
      .order('fifo_seq')
      .order('seq')
      .abortSignal(signal),
  );
  if (error) throw error;
  return data as OpenLot[];
}

/** Completes or corrects the cost of what remains of a lot; past sales are not touched. */
export async function setLotCost(id: string, lot: Pick<OpenLot, 'id' | 'remaining_milli'>, unitCost: Millimes): Promise<void> {
  await call('set_lot_cost', { p: { id, lot_id: lot.id, remaining_milli: lot.remaining_milli, unit_cost_millimes: unitCost } });
}

// ---- journal --------------------------------------------------------------------------------

export type JournalLot = {
  day: BusinessDate;
  quantityMilli: Milli;
  cost: Millimes | null;
  unitCost: Millimes | null;
  source: StockLot['source'];
  reference: string | null;
};

export type JournalRow = {
  id: string;
  seq: number;
  productId: string;
  productName: string;
  categoryName: string;
  type: StockMovementType;
  unit: StockUnit;
  quantityMilli: Milli;
  beforeMilli: Milli;
  afterMilli: Milli;
  reason: string | null;
  occurredAt: string;
  createdAt: string;
  saleNumber: number | null;
  supplier: string | null;
  reference: string | null;
  purchaseDate: BusinessDate | null;
  /** Cost of the part whose cost is known. */
  knownCost: Millimes;
  unknownMilli: Milli;
  /** Null unless the cost of the whole quantity is known. */
  unitCost: Millimes | null;
  totalCost: Millimes | null;
  lots: JournalLot[];
};

export function parseJournal(raw: unknown): JournalRow[] {
  return list(raw, 'mouvements').map((value) => {
    const r = obj(value, 'mouvement');
    const cost = (v: unknown) => (v === null || v === undefined ? null : Math.abs(signed(v, 'coût')));
    return {
      id: text(r.id, 'mouvement'),
      seq: int(r.seq, 'mouvement'),
      productId: text(r.product_id, 'produit'),
      productName: text(r.product_name, 'produit'),
      categoryName: text(r.category_name, 'catégorie'),
      type: text(r.type, 'type') as StockMovementType,
      unit: unitOf(r.unit, 'unité'),
      quantityMilli: signed(r.quantity_milli, 'quantité'),
      beforeMilli: int(r.before_milli, 'quantité'),
      afterMilli: int(r.after_milli, 'quantité'),
      reason: textOrNull(r.reason, 'motif'),
      occurredAt: text(r.occurred_at, 'date'),
      createdAt: text(r.created_at, 'date'),
      saleNumber: intOrNull(r.sale_number, 'vente'),
      supplier: textOrNull(r.supplier, 'fournisseur'),
      reference: textOrNull(r.reference, 'référence'),
      purchaseDate: textOrNull(r.purchase_date, 'date'),
      knownCost: int(r.known_cost, 'coût'),
      unknownMilli: int(r.unknown_milli, 'quantité'),
      unitCost: intOrNull(r.unit_cost, 'coût'),
      totalCost: intOrNull(r.total_cost, 'coût'),
      lots: list(r.lots, 'lots').map((lot) => {
        const l = obj(lot, 'lot');
        return {
          day: text(l.day, 'lot'),
          quantityMilli: signed(l.quantity_milli, 'lot'),
          cost: cost(l.cost),
          unitCost: intOrNull(l.unit_cost, 'lot'),
          source: text(l.source, 'lot') as StockLot['source'],
          reference: textOrNull(l.reference, 'lot'),
        };
      }),
    };
  });
}

/** Groups offered by the history; each one covers the server's movement types. */
export type JournalKind = 'purchase' | 'sale' | 'loss' | 'exit' | 'adjustment' | 'cancellation';

export const JOURNAL_KINDS: { kind: JournalKind; label: string; types: StockMovementType[] }[] = [
  { kind: 'purchase', label: 'Achats', types: ['entry'] },
  { kind: 'sale', label: 'Ventes', types: ['sale'] },
  { kind: 'loss', label: 'Pertes', types: ['loss'] },
  { kind: 'exit', label: 'Sorties', types: ['exit'] },
  { kind: 'adjustment', label: 'Ajustements', types: ['correction', 'initial'] },
  { kind: 'cancellation', label: 'Annulations', types: ['sale_cancel', 'purchase_cancel'] },
];

export type JournalFilters = {
  from: BusinessDate | null;
  to: BusinessDate | null;
  productId: string | null;
  categoryId: string | null;
  kinds: JournalKind[];
  search: string;
};

export const NO_JOURNAL_FILTERS: JournalFilters = { from: null, to: null, productId: null, categoryId: null, kinds: [], search: '' };

export async function fetchJournal(filters: JournalFilters, before: number | null = null, limit = REPORT_PAGE_SIZE): Promise<JournalRow[]> {
  const types = JOURNAL_KINDS.filter((k) => filters.kinds.includes(k.kind)).flatMap((k) => k.types);
  return parseJournal(
    await call('movements_report', {
      p: {
        from: filters.from,
        to: filters.to,
        product_id: filters.productId,
        category_id: filters.categoryId,
        types: types.length > 0 ? types : null,
        search: filters.search.trim() || null,
        before_seq: before,
        limit,
      },
    }),
  );
}
