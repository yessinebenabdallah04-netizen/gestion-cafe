/**
 * Statistics report: parsing of the stats_report answer and every derived
 * figure the screens show. Pure functions, integer millimes only.
 *
 * Revenue here is always GROSS revenue (sum of validated sales), never profit.
 * Cancelled sales are already excluded by the server; they only appear as a
 * count.
 */
import type { BusinessDate } from '@/lib/dates';
import { assertMillimes, shareBasisPoints, type Millimes } from '@/lib/money';

import { daysBetween, formatDayMonth, monthShortLabel, startOfWeek, weekdayShort, type Period } from './periods';

export type Totals = { revenue: Millimes; sales: number; items: number; cancelled: number };
export type DayRow = Totals & { date: BusinessDate };
export type HourRow = { hour: number; revenue: Millimes; sales: number };
export type ProductRow = {
  id: string;
  name: string;
  category: string;
  active: boolean;
  quantity: number;
  revenue: Millimes;
  shareBp: number;
};
export type CategoryRow = { id: string; name: string; quantity: number; revenue: Millimes; shareBp: number };

export type StatsReport = {
  from: BusinessDate;
  to: BusinessDate;
  totals: Totals;
  previous: Totals & { from: BusinessDate; to: BusinessDate };
  days: DayRow[];
  hours: HourRow[];
  products: ProductRow[];
  categories: CategoryRow[];
};

export class ReportFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReportFormatError';
  }
}

type Raw = Record<string, unknown>;

export function obj(value: unknown, what: string): Raw {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ReportFormatError(`${what} manquant`);
  return value as Raw;
}

export function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new ReportFormatError(`${what} manquant`);
  return value;
}

/** Non-negative safe integer (JSON numbers; bigint may also come as a string). */
export function int(value: unknown, what: string): number {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new ReportFormatError(`${what} invalide`);
  return n;
}

export function text(value: unknown, what: string): string {
  if (typeof value !== 'string') throw new ReportFormatError(`${what} invalide`);
  return value;
}

export function parseTotals(raw: unknown, what: string): Totals {
  const o = obj(raw, what);
  return {
    revenue: int(o.revenue, `${what}.revenue`),
    sales: int(o.sales, `${what}.sales`),
    items: int(o.items, `${what}.items`),
    cancelled: int(o.cancelled, `${what}.cancelled`),
  };
}

/** Checks and converts the JSON returned by stats_report. Throws ReportFormatError. */
export function parseStatsReport(raw: unknown): StatsReport {
  const o = obj(raw, 'rapport');
  const previous = obj(o.previous, 'previous');
  return {
    from: text(o.from, 'from'),
    to: text(o.to, 'to'),
    totals: parseTotals(o.totals, 'totals'),
    previous: {
      ...parseTotals(previous, 'previous'),
      from: text(previous.from, 'previous.from'),
      to: text(previous.to, 'previous.to'),
    },
    days: list(o.days, 'days').map((d) => ({ ...parseTotals(d, 'day'), date: text(obj(d, 'day').date, 'day.date') })),
    hours: parseHourRows(o.hours),
    products: parseProductRows(o.products),
    categories: parseCategoryRows(o.categories),
  };
}

export function parseHourRows(raw: unknown): HourRow[] {
  return list(raw, 'hours').map((h) => {
    const r = obj(h, 'hour');
    return { hour: int(r.hour, 'hour'), revenue: int(r.revenue, 'hour.revenue'), sales: int(r.sales, 'hour.sales') };
  });
}

export function parseProductRows(raw: unknown): ProductRow[] {
  return list(raw, 'products').map((p) => {
    const r = obj(p, 'product');
    return {
      id: text(r.id, 'product.id'),
      name: text(r.name, 'product.name'),
      category: text(r.category, 'product.category'),
      active: r.active === true,
      quantity: int(r.quantity, 'product.quantity'),
      revenue: int(r.revenue, 'product.revenue'),
      shareBp: int(r.share_bp, 'product.share_bp'),
    };
  });
}

export function parseCategoryRows(raw: unknown): CategoryRow[] {
  return list(raw, 'categories').map((c) => {
    const r = obj(c, 'category');
    return {
      id: text(r.id, 'category.id'),
      name: text(r.name, 'category.name'),
      quantity: int(r.quantity, 'category.quantity'),
      revenue: int(r.revenue, 'category.revenue'),
      shareBp: int(r.share_bp, 'category.share_bp'),
    };
  });
}

// ---- KPIs ------------------------------------------------------------------

/** Average sale amount in millimes, rounded half up. 0 when there are no sales. */
export function averageSaleMillimes(revenue: Millimes, sales: number): Millimes {
  assertMillimes(revenue);
  if (!Number.isSafeInteger(sales) || sales <= 0) return 0;
  return Math.floor((revenue * 2 + sales) / (sales * 2));
}

export type Change =
  | { kind: 'none' } // nothing in either period
  | { kind: 'new' } // nothing before, something now
  | { kind: 'same' }
  | { kind: 'up' | 'down'; bp: number }; // relative change in basis points (1250 = 12.50 %)

/** Relative change from `previous` to `current`, integers only. */
export function compareValues(current: number, previous: number): Change {
  if (previous === 0) return current === 0 ? { kind: 'none' } : { kind: 'new' };
  if (current === previous) return { kind: 'same' };
  const diff = Math.abs(current - previous);
  const bp = Math.floor((diff * 10000 * 2 + previous) / (previous * 2));
  return { kind: current > previous ? 'up' : 'down', bp };
}

/** "+12.5 %", "−3 %", "=", "Nouveau", "—". */
export function formatChange(change: Change): string {
  switch (change.kind) {
    case 'none':
      return '—';
    case 'new':
      return 'Nouveau';
    case 'same':
      return 'Stable';
    default: {
      const tenths = Math.floor((change.bp + 5) / 10); // basis points → tenths of a percent, half up
      const whole = Math.floor(tenths / 10);
      const decimal = tenths % 10;
      const value = decimal === 0 ? `${whole}` : `${whole},${decimal}`;
      return `${change.kind === 'up' ? '+' : '−'}${value} %`;
    }
  }
}

/** French percentage from basis points, "52,94 %". */
export function formatShare(bp: number): string {
  const whole = Math.floor(bp / 100);
  const fraction = bp % 100;
  if (fraction === 0) return `${whole} %`;
  return `${whole},${String(fraction).padStart(2, '0').replace(/0$/, '')} %`;
}

export type Kpis = {
  revenue: Millimes;
  sales: number;
  items: number;
  cancelled: number;
  average: Millimes;
  revenueChange: Change;
  salesChange: Change;
  averageChange: Change;
  itemsChange: Change;
  previousRevenue: Millimes;
};

export function computeKpis(report: StatsReport): Kpis {
  const { totals: t, previous: p } = report;
  const average = averageSaleMillimes(t.revenue, t.sales);
  const previousAverage = averageSaleMillimes(p.revenue, p.sales);
  return {
    revenue: t.revenue,
    sales: t.sales,
    items: t.items,
    cancelled: t.cancelled,
    average,
    revenueChange: compareValues(t.revenue, p.revenue),
    salesChange: compareValues(t.sales, p.sales),
    averageChange: compareValues(average, previousAverage),
    itemsChange: compareValues(t.items, p.items),
    previousRevenue: p.revenue,
  };
}

// ---- products and categories ----------------------------------------------

/** Best sellers: largest quantity first (then revenue), sold products only. */
export function bestSellers(products: readonly ProductRow[], limit: number): ProductRow[] {
  return products
    .filter((p) => p.quantity > 0)
    .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue || a.name.localeCompare(b.name, 'fr'))
    .slice(0, limit);
}

/**
 * Least sellers: smallest quantity first among active products, including
 * products with no sale at all (spec: "flag zero-sale products").
 */
export function leastSellers(products: readonly ProductRow[], limit: number): ProductRow[] {
  return products
    .filter((p) => p.active)
    .sort((a, b) => a.quantity - b.quantity || a.revenue - b.revenue || a.name.localeCompare(b.name, 'fr'))
    .slice(0, limit);
}

export function unsoldProducts(products: readonly ProductRow[]): ProductRow[] {
  return products.filter((p) => p.active && p.quantity === 0);
}

export type ProductSort = 'quantity' | 'revenue';

export function sortProducts(products: readonly ProductRow[], by: ProductSort): ProductRow[] {
  return [...products].sort((a, b) =>
    by === 'quantity'
      ? b.quantity - a.quantity || b.revenue - a.revenue || a.name.localeCompare(b.name, 'fr')
      : b.revenue - a.revenue || b.quantity - a.quantity || a.name.localeCompare(b.name, 'fr'),
  );
}

/**
 * Shares recomputed on the device from revenues (same half-up basis-point rule
 * as the server); used as a cross-check in tests and when rows are filtered.
 */
export function sharesOf<T extends { revenue: Millimes }>(rows: readonly T[]): number[] {
  const total = rows.reduce((sum, r) => sum + r.revenue, 0);
  return rows.map((r) => shareBasisPoints(r.revenue, total));
}

// ---- charts ----------------------------------------------------------------

export type ChartPoint = {
  key: string;
  /** Short axis label: "lun.", "12/12", "9h", "déc." */
  label: string;
  /** Full label for the selected bar and screen readers. */
  title: string;
  revenue: Millimes;
  sales: number;
};

export type ChartGrouping = 'hour' | 'day' | 'week' | 'month';

/** One day → hours; up to 31 days → days; up to 140 days → weeks; longer → months. */
export function chartGrouping(period: Pick<Period, 'from' | 'to'>): ChartGrouping {
  const length = daysBetween(period.from, period.to);
  if (length === 1) return 'hour';
  if (length <= 31) return 'day';
  if (length <= 140) return 'week';
  return 'month';
}

export function chartPoints(report: StatsReport, grouping: ChartGrouping): ChartPoint[] {
  if (grouping === 'hour') {
    const withSales = report.hours.filter((h) => h.sales > 0).map((h) => h.hour);
    // Café opening hours by default; widened to any hour that had sales.
    const first = Math.min(7, ...withSales);
    const last = Math.max(22, ...withSales);
    return report.hours
      .filter((h) => h.hour >= first && h.hour <= last)
      .map((h) => ({
        key: `h${h.hour}`,
        label: `${h.hour}h`,
        title: `De ${h.hour}h à ${h.hour + 1}h`,
        revenue: h.revenue,
        sales: h.sales,
      }));
  }
  if (grouping === 'day') {
    const short = report.days.length <= 7;
    return report.days.map((d) => ({
      key: d.date,
      label: short ? weekdayShort(d.date) : formatDayMonth(d.date),
      title: `${weekdayShort(d.date)} ${formatDayMonth(d.date)}`,
      revenue: d.revenue,
      sales: d.sales,
    }));
  }
  const buckets = new Map<string, ChartPoint>();
  for (const d of report.days) {
    const key = grouping === 'week' ? startOfWeek(d.date) : d.date.slice(0, 7);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket =
        grouping === 'week'
          ? { key, label: formatDayMonth(key), title: `Semaine du ${formatDayMonth(key)}`, revenue: 0, sales: 0 }
          : {
              key,
              label: monthShortLabel(d.date),
              title: `${monthShortLabel(d.date)} ${key.slice(0, 4)}`,
              revenue: 0,
              sales: 0,
            };
      buckets.set(key, bucket);
    }
    bucket.revenue += d.revenue;
    bucket.sales += d.sales;
  }
  return [...buckets.values()];
}

/** True when the period has no validated and no cancelled sale. */
export function isEmptyReport(report: StatsReport): boolean {
  return report.totals.sales === 0 && report.totals.cancelled === 0;
}
