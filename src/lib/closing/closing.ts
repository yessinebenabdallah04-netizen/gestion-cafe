/**
 * Daily closing: the figures the owner reviews, and the snapshot the server
 * stores when the day is closed. Everything is computed by the database
 * (validated sales only, Africa/Tunis business date, integer millimes); this
 * module only checks and reshapes it.
 */
import { isBusinessDate, type BusinessDate } from '@/lib/dates';
import type { Millimes } from '@/lib/money';
import {
  averageSaleMillimes,
  bestSellers,
  int,
  list,
  obj,
  parseCategoryRows,
  parseHourRows,
  parseProductRows,
  parseTotals,
  ReportFormatError,
  text,
  type CategoryRow,
  type HourRow,
  type ProductRow,
  type StatsReport,
  type Totals,
} from '@/lib/stats/report';

export const DEFAULT_CAFE_NAME = 'CaféManager';

/** What a closing report shows, for the review before closing and for a stored closing. */
export type ClosingSummary = {
  date: BusinessDate;
  cafeName: string | null;
  totals: Totals;
  average: Millimes;
  /** Best seller first; every product of the owner, zero sales included. */
  products: ProductRow[];
  categories: CategoryRow[];
  hours: HourRow[];
};

/** One line of the closing history. */
export type ClosingListItem = {
  id: string;
  date: BusinessDate;
  revenue: Millimes;
  sales: number;
  cancelled: number;
  items: number;
  average: Millimes;
  closedAt: string;
};

/** A stored closing with its snapshot. */
export type Closing = ClosingListItem & {
  summary: ClosingSummary;
  fingerprint: string | null;
  /**
   * The database recomputed the fingerprint and it matches, and the snapshot
   * agrees with the stored totals. False means the closing was changed outside
   * the app and must not be trusted.
   */
  intact: boolean;
};

/** The figures the owner confirms; the server refuses the closing if they changed meanwhile. */
export type ClosingExpectation = {
  p_expected_sales: number;
  p_expected_revenue: Millimes;
  p_expected_cancelled: number;
};

export function summaryFromReport(report: StatsReport, cafeName: string | null): ClosingSummary {
  if (report.from !== report.to) throw new ReportFormatError('Une clôture porte sur une seule journée');
  return {
    date: report.from,
    cafeName: cleanCafeName(cafeName),
    totals: report.totals,
    average: averageSaleMillimes(report.totals.revenue, report.totals.sales),
    products: sortForClosing(report.products),
    categories: report.categories,
    hours: report.hours,
  };
}

export function closingExpectation(summary: ClosingSummary): ClosingExpectation {
  return {
    p_expected_sales: summary.totals.sales,
    p_expected_revenue: summary.totals.revenue,
    p_expected_cancelled: summary.totals.cancelled,
  };
}

/** Best seller first (revenue, then quantity, then name); unsold products last. */
export function sortForClosing(products: readonly ProductRow[]): ProductRow[] {
  return [...products].sort(
    (a, b) => b.revenue - a.revenue || b.quantity - a.quantity || a.name.localeCompare(b.name, 'fr'),
  );
}

export function soldProducts(summary: ClosingSummary): ProductRow[] {
  return summary.products.filter((p) => p.quantity > 0);
}

export function topProducts(summary: ClosingSummary, limit = 3): ProductRow[] {
  return bestSellers(summary.products, limit);
}

/** Categories that sold something, best first. */
export function soldCategories(summary: ClosingSummary): CategoryRow[] {
  return summary.categories
    .filter((c) => c.quantity > 0)
    .sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name, 'fr'));
}

export function isEmptySummary(summary: ClosingSummary): boolean {
  return summary.totals.sales === 0 && summary.totals.cancelled === 0;
}

export function cleanCafeName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  return trimmed ? trimmed : null;
}

export function displayCafeName(summary: Pick<ClosingSummary, 'cafeName'>, fallback: string | null = null): string {
  return summary.cafeName ?? cleanCafeName(fallback) ?? DEFAULT_CAFE_NAME;
}

// ---- Parsing rows from daily_closures ----------------------------------------

export const CLOSING_LIST_COLUMNS =
  'id, business_date, total_revenue_millimes, total_transactions, cancelled_transactions, total_products_sold, average_sale_millimes, closed_at';
export const CLOSING_COLUMNS = `${CLOSING_LIST_COLUMNS}, snapshot, integrity_sha256, closure_intact`;

function date(value: unknown, what: string): BusinessDate {
  const d = text(value, what);
  if (!isBusinessDate(d)) throw new ReportFormatError(`${what} invalide`);
  return d;
}

export function parseClosingListRow(raw: unknown): ClosingListItem {
  const r = obj(raw, 'clôture');
  return {
    id: text(r.id, 'id'),
    date: date(r.business_date, 'business_date'),
    revenue: int(r.total_revenue_millimes, 'total_revenue_millimes'),
    sales: int(r.total_transactions, 'total_transactions'),
    cancelled: int(r.cancelled_transactions, 'cancelled_transactions'),
    items: int(r.total_products_sold, 'total_products_sold'),
    average: int(r.average_sale_millimes, 'average_sale_millimes'),
    closedAt: text(r.closed_at, 'closed_at'),
  };
}

export function parseClosingList(raw: unknown): ClosingListItem[] {
  return list(raw, 'clôtures').map(parseClosingListRow);
}

export function parseClosing(raw: unknown): Closing {
  const item = parseClosingListRow(raw);
  const r = obj(raw, 'clôture');
  const s = obj(r.snapshot, 'snapshot');
  const totals = parseTotals(s.totals, 'snapshot.totals');
  const summary: ClosingSummary = {
    date: date(s.business_date, 'snapshot.business_date'),
    cafeName: cleanCafeName(s.cafe_name),
    totals,
    average: int(s.average_sale, 'snapshot.average_sale'),
    products: sortForClosing(parseProductRows(s.products)),
    categories: parseCategoryRows(s.categories),
    hours: parseHourRows(s.hours),
  };
  const fingerprint = typeof r.integrity_sha256 === 'string' ? r.integrity_sha256 : null;
  const consistent =
    summary.date === item.date &&
    totals.revenue === item.revenue &&
    totals.sales === item.sales &&
    totals.cancelled === item.cancelled &&
    totals.items === item.items &&
    summary.average === item.average;
  return { ...item, summary, fingerprint, intact: r.closure_intact === true && consistent };
}

export const CAFE_NAME_MAX = 80;

/** French error for the café name field, or null when it can be saved. */
export function validateCafeName(name: string): string | null {
  const trimmed = name.trim();
  if ([...trimmed].length > CAFE_NAME_MAX) return `Le nom du café ne peut pas dépasser ${CAFE_NAME_MAX} caractères.`;
  return null;
}
