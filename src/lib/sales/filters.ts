/**
 * Sales history filters: date, status, sale number and product. Pure
 * functions (no React, no network), so every rule is unit-tested. The
 * database applies the same filters (filtered_sales / sales_history_summary);
 * this module turns the owner's choices into those parameters and into
 * French labels.
 */
import { addDays, isBusinessDate, type BusinessDate } from '@/lib/dates';
import type { Millimes } from '@/lib/money';
import { formatFrDate, periodContaining } from '@/lib/stats/periods';

export type DateFilter =
  | { kind: 'all' }
  | { kind: 'today' }
  | { kind: 'yesterday' }
  | { kind: 'week' }
  | { kind: 'month' }
  | { kind: 'custom'; from: BusinessDate; to: BusinessDate };

export type DateFilterKind = DateFilter['kind'];

export type StatusFilter = 'all' | 'validated' | 'cancelled';

export type ProductChoice = { id: string; name: string; active: boolean };

export type HistoryFilters = {
  date: DateFilter;
  status: StatusFilter;
  /** Exact sale number, or null for any. */
  saleNumber: number | null;
  product: ProductChoice | null;
};

export const DEFAULT_FILTERS: HistoryFilters = {
  date: { kind: 'all' },
  status: 'all',
  saleNumber: null,
  product: null,
};

export const DATE_FILTERS: { kind: Exclude<DateFilterKind, 'custom'> | 'custom'; label: string }[] = [
  { kind: 'all', label: 'Toutes les dates' },
  { kind: 'today', label: 'Aujourd’hui' },
  { kind: 'yesterday', label: 'Hier' },
  { kind: 'week', label: 'Cette semaine' },
  { kind: 'month', label: 'Ce mois' },
  { kind: 'custom', label: 'Période personnalisée' },
];

export const STATUS_FILTERS: { status: StatusFilter; label: string }[] = [
  { status: 'all', label: 'Toutes les ventes' },
  { status: 'validated', label: 'Ventes terminées' },
  { status: 'cancelled', label: 'Ventes annulées' },
];

/** Inclusive business-date range (Africa/Tunis) of a date filter, or null for "all dates". */
export function dateRange(filter: DateFilter, today: BusinessDate): { from: BusinessDate; to: BusinessDate } | null {
  switch (filter.kind) {
    case 'all':
      return null;
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const d = addDays(today, -1);
      return { from: d, to: d };
    }
    case 'week': {
      const p = periodContaining('week', today, today);
      return { from: p.from, to: p.to };
    }
    case 'month': {
      const p = periodContaining('month', today, today);
      return { from: p.from, to: p.to };
    }
    case 'custom':
      return { from: filter.from, to: filter.to };
  }
}

export type FilterParams = {
  p_from: BusinessDate | null;
  p_to: BusinessDate | null;
  p_status: 'validated' | 'cancelled' | null;
  p_sale_number: number | null;
  p_product_id: string | null;
};

/** Parameters of filtered_sales / sales_history_summary. */
export function toParams(filters: HistoryFilters, today: BusinessDate): FilterParams {
  const range = dateRange(filters.date, today);
  return {
    p_from: range?.from ?? null,
    p_to: range?.to ?? null,
    p_status: filters.status === 'all' ? null : filters.status,
    p_sale_number: filters.saleNumber,
    p_product_id: filters.product?.id ?? null,
  };
}

/** Stable key of a request: same key, same answer. */
export function paramsKey(params: FilterParams): string {
  return [params.p_from, params.p_to, params.p_status, params.p_sale_number, params.p_product_id]
    .map((v) => (v === null ? '' : String(v)))
    .join('|');
}

export function paramsFromKey(key: string): FilterParams {
  const [from, to, status, number, product] = key.split('|');
  return {
    p_from: from || null,
    p_to: to || null,
    p_status: status === 'validated' || status === 'cancelled' ? status : null,
    p_sale_number: number ? Number(number) : null,
    p_product_id: product || null,
  };
}

export function isDefaultFilters(filters: HistoryFilters): boolean {
  return (
    filters.date.kind === 'all' && filters.status === 'all' && filters.saleNumber === null && filters.product === null
  );
}

export function activeFilterCount(filters: HistoryFilters): number {
  return (
    (filters.date.kind === 'all' ? 0 : 1) +
    (filters.status === 'all' ? 0 : 1) +
    (filters.saleNumber === null ? 0 : 1) +
    (filters.product === null ? 0 : 1)
  );
}

export function dateFilterLabel(filter: DateFilter): string {
  if (filter.kind === 'custom') {
    return filter.from === filter.to
      ? `Le ${formatFrDate(filter.from)}`
      : `Du ${formatFrDate(filter.from)} au ${formatFrDate(filter.to)}`;
  }
  return DATE_FILTERS.find((d) => d.kind === filter.kind)?.label ?? '';
}

export type ActiveFilter = { key: 'date' | 'status' | 'saleNumber' | 'product'; label: string };

/** One removable label per active filter, in a fixed order. */
export function activeFilters(filters: HistoryFilters, today: BusinessDate): ActiveFilter[] {
  const out: ActiveFilter[] = [];
  if (filters.date.kind !== 'all') {
    const range = dateRange(filters.date, today);
    const detail =
      filters.date.kind === 'custom' || !range
        ? ''
        : range.from === range.to
          ? ` (${formatFrDate(range.from)})`
          : ` (${formatFrDate(range.from)} – ${formatFrDate(range.to)})`;
    out.push({ key: 'date', label: dateFilterLabel(filters.date) + detail });
  }
  if (filters.status !== 'all') {
    out.push({ key: 'status', label: STATUS_FILTERS.find((s) => s.status === filters.status)?.label ?? '' });
  }
  if (filters.saleNumber !== null) out.push({ key: 'saleNumber', label: `Vente n° ${filters.saleNumber}` });
  if (filters.product) {
    out.push({ key: 'product', label: `Produit : ${filters.product.name}${filters.product.active ? '' : ' (désactivé)'}` });
  }
  return out;
}

export function removeFilter(filters: HistoryFilters, key: ActiveFilter['key']): HistoryFilters {
  switch (key) {
    case 'date':
      return { ...filters, date: { kind: 'all' } };
    case 'status':
      return { ...filters, status: 'all' };
    case 'saleNumber':
      return { ...filters, saleNumber: null };
    case 'product':
      return { ...filters, product: null };
  }
}

// ---- sale number search -------------------------------------------------------

export const MAX_SALE_NUMBER = 2_147_483_647;

export type SaleNumberInput = { ok: true; value: number | null } | { ok: false; error: string };

/** "" → no search; "12", " n°12 ", "#12" → 12; anything else → a French error (no request). */
export function parseSaleNumber(text: string): SaleNumberInput {
  const cleaned = text.trim().replace(/^(n°|no|n|#)\s*/i, '');
  if (cleaned === '') return { ok: true, value: null };
  if (!/^\d+$/.test(cleaned)) return { ok: false, error: 'Saisissez un numéro de vente (chiffres uniquement).' };
  const value = Number(cleaned);
  if (value <= 0 || value > MAX_SALE_NUMBER) return { ok: false, error: 'Ce numéro de vente n’existe pas.' };
  return { ok: true, value };
}

// ---- custom range ---------------------------------------------------------------

export function customDateFilter(from: BusinessDate, to: BusinessDate): DateFilter {
  if (!isBusinessDate(from) || !isBusinessDate(to) || from > to) throw new Error('Période invalide');
  return { kind: 'custom', from, to };
}

// ---- summary ----------------------------------------------------------------------

export type HistorySummary = {
  completed: number;
  cancelled: number;
  revenue: Millimes;
  items: number;
  average: Millimes;
  /** Only with a product filter: that product's share of the completed sales. */
  product: { quantity: number; revenue: Millimes } | null;
};

export class SummaryFormatError extends Error {}

function int(value: unknown, what: string): number {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new SummaryFormatError(`${what} invalide`);
  return n;
}

export function parseHistorySummary(raw: unknown): HistorySummary {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SummaryFormatError('résumé manquant');
  const r = raw as Record<string, unknown>;
  let product: HistorySummary['product'] = null;
  if (r.product !== null && r.product !== undefined) {
    if (typeof r.product !== 'object') throw new SummaryFormatError('product invalide');
    const p = r.product as Record<string, unknown>;
    product = { quantity: int(p.quantity, 'product.quantity'), revenue: int(p.revenue, 'product.revenue') };
  }
  return {
    completed: int(r.completed, 'completed'),
    cancelled: int(r.cancelled, 'cancelled'),
    revenue: int(r.revenue, 'revenue'),
    items: int(r.items, 'items'),
    average: int(r.average, 'average'),
    product,
  };
}

export function emptyResultMessage(filters: HistoryFilters): { title: string; message: string } {
  if (isDefaultFilters(filters)) {
    return { title: 'Aucune vente enregistrée', message: 'Les ventes validées dans l’onglet Vente apparaîtront ici.' };
  }
  if (filters.saleNumber !== null && activeFilterCount(filters) === 1) {
    return {
      title: `Aucune vente n° ${filters.saleNumber}`,
      message: 'Vérifiez le numéro, ou réinitialisez les filtres pour revoir tout l’historique.',
    };
  }
  return {
    title: 'Aucune vente ne correspond',
    message: 'Aucune vente ne correspond aux filtres choisis. Modifiez-les ou réinitialisez les filtres.',
  };
}
