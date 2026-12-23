/**
 * Gross profit: parsing of the profit_report answer and every derived figure.
 * Pure functions, integer millimes only.
 *
 * Revenue counts every validated sale. Profit and margin cover only the lines
 * whose cost is completely known (`knownRevenue` and `cost` are about the same
 * lines). An unknown cost is never replaced by zero: the profit is then null, or
 * partial and shown as such.
 */
import type { BusinessDate } from '@/lib/dates';
import { formatKnownCost, shareBasisPoints, type Millimes } from '@/lib/money';
import { formatDayMonth, monthShortLabel, startOfWeek, weekdayShort } from '@/lib/stats/periods';
import { formatShare, int, list, obj, text, type ChartGrouping } from '@/lib/stats/report';

export type Figures = { revenue: Millimes; knownRevenue: Millimes; cost: Millimes };
export type SoldFigures = Figures & { quantity: number; knownQuantity: number };
export type ProfitDay = Figures & { date: BusinessDate; sales: number; stockValue: Millimes; stockUnknown: number };
export type ProfitMonth = Figures & { month: string };
export type ProfitRow = SoldFigures & { id: string; name: string; category: string };
export type CostFigure = { count: number; cost: Millimes; unknownCount: number };

export type ProfitReport = {
  from: BusinessDate;
  to: BusinessDate;
  totals: SoldFigures & { sales: number };
  days: ProfitDay[];
  /** The twelve months that end with the period. */
  months: ProfitMonth[];
  products: ProfitRow[];
  categories: ProfitRow[];
  purchases: CostFigure;
  losses: CostFigure;
  exits: CostFigure;
  /** Counted less than expected. */
  missing: CostFigure;
  /** Counted more than expected: its cost is always unknown. */
  surplus: CostFigure;
};

type Raw = Record<string, unknown>;

const figures = (r: Raw): Figures => ({
  revenue: int(r.revenue, 'chiffre d’affaires'),
  knownRevenue: int(r.known_revenue, 'chiffre d’affaires'),
  cost: int(r.cost, 'coût'),
});

const costFigure = (raw: unknown): CostFigure => {
  const r = obj(raw, 'coûts');
  return { count: int(r.count, 'nombre'), cost: int(r.cost, 'coût'), unknownCount: int(r.unknown_count, 'nombre') };
};

const rowOf = (raw: unknown): ProfitRow => {
  const r = obj(raw, 'ligne');
  return {
    ...figures(r),
    id: text(r.id, 'ligne'),
    name: text(r.name, 'nom'),
    category: typeof r.category === 'string' ? r.category : '',
    quantity: int(r.quantity, 'quantité'),
    knownQuantity: int(r.known_quantity, 'quantité'),
  };
};

export function parseProfitReport(raw: unknown): ProfitReport {
  const o = obj(raw, 'rapport');
  const totals = obj(o.totals, 'totaux');
  const movements = obj(o.movements, 'mouvements');
  return {
    from: text(o.from, 'from'),
    to: text(o.to, 'to'),
    totals: {
      ...figures(totals),
      sales: int(totals.sales, 'ventes'),
      quantity: int(totals.items, 'quantité'),
      knownQuantity: int(totals.known_items, 'quantité'),
    },
    days: list(o.days, 'jours').map((value) => {
      const r = obj(value, 'jour');
      return {
        ...figures(r),
        date: text(r.date, 'jour'),
        sales: int(r.sales, 'ventes'),
        stockValue: int(r.stock_value, 'stock'),
        stockUnknown: int(r.stock_unknown, 'stock'),
      };
    }),
    months: list(o.months, 'mois').map((value) => {
      const r = obj(value, 'mois');
      return { ...figures(r), month: text(r.month, 'mois') };
    }),
    products: list(o.products, 'produits').map(rowOf),
    categories: list(o.categories, 'catégories').map(rowOf),
    purchases: costFigure(o.purchases),
    losses: costFigure(movements.loss),
    exits: costFigure(movements.exit),
    missing: costFigure(movements.adjust_out),
    surplus: costFigure(movements.adjust_in),
  };
}

// ---- gross profit --------------------------------------------------------------------

/** complete: every sale has a known cost. partial: some do. unknown: none. none: nothing sold. */
export type Reliability = 'complete' | 'partial' | 'unknown' | 'none';

export const RELIABILITY_LABELS: Record<Reliability, string> = {
  complete: 'Complet',
  partial: 'Partiel',
  unknown: 'Coût inconnu',
  none: 'Aucune vente',
};

export type Profit = {
  reliability: Reliability;
  /** Null when no cost is known: never revenue minus zero. */
  profit: Millimes | null;
  /** Profit / covered revenue, in basis points (may be negative). */
  marginBp: number | null;
  /** Share of revenue whose cost is known. */
  coveredBp: number;
  /** Revenue whose cost is unknown. */
  unknownRevenue: Millimes;
};

export function profitOf({ revenue, knownRevenue, cost }: Figures): Profit {
  const unknownRevenue = revenue - knownRevenue;
  const reliability = revenue === 0 ? 'none' : knownRevenue === 0 ? 'unknown' : unknownRevenue > 0 ? 'partial' : 'complete';
  if (knownRevenue === 0) return { reliability, profit: null, marginBp: null, coveredBp: 0, unknownRevenue };
  const profit = knownRevenue - cost;
  const margin = shareBasisPoints(Math.abs(profit), knownRevenue);
  // Never "100 %" while something is missing.
  const covered = shareBasisPoints(knownRevenue, revenue);
  return {
    reliability,
    profit,
    marginBp: profit < 0 ? -margin : margin,
    coveredBp: unknownRevenue > 0 ? Math.min(covered, 9_999) : covered,
    unknownRevenue,
  };
}

/** Cost of the goods sold, as displayed: "Inconnu" or "… (connu)" when sales have no known cost. */
export function soldCostText(sold: Figures): string {
  return formatKnownCost(sold.cost, sold.revenue > sold.knownRevenue);
}

/** Cost of purchases, losses or other movements, as displayed. */
export function costText(figure: CostFigure): string {
  return formatKnownCost(figure.cost, figure.unknownCount > 0);
}

/** "2 articles sans coût connu", or null when every cost is known. */
export function missingCostText(count: number, one: string, many: string): string | null {
  return count > 0 ? `${count} ${count > 1 ? many : one} sans coût connu` : null;
}

export const soldMissingText = (sold: SoldFigures) => missingCostText(sold.quantity - sold.knownQuantity, 'article', 'articles');

/** "3.500 DT (connu) — 2 articles sans coût connu": what is known, then what is missing (the number stays with its word). */
export const withMissing = (cost: string, missing: string | null) => (missing ? `${cost} — ${missing.replace(' ', '\u00a0')}` : cost);

/** "42,5 %", "−8 %", or "—" when unknown. */
export function formatMargin(bp: number | null): string {
  if (bp === null) return '—';
  return bp < 0 ? `−${formatShare(-bp)}` : formatShare(bp);
}

/** Most profitable first; rows without any known cost come last, by revenue. */
export function sortByProfit<T extends Figures & { name: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    const [x, y] = [profitOf(a).profit, profitOf(b).profit];
    if (x !== null && y !== null) return y - x || a.name.localeCompare(b.name, 'fr');
    if (x === null && y === null) return b.revenue - a.revenue || a.name.localeCompare(b.name, 'fr');
    return x === null ? 1 : -1;
  });
}

/** Where the cost of the stock that left went. Purchases are not in it: they would count the same goods twice. */
export function costShares(report: ProfitReport): { key: string; label: string; cost: Millimes; text: string; missing: string | null; shareBp: number }[] {
  const rows = [
    { key: 'sold', label: 'Produits vendus', cost: report.totals.cost, text: soldCostText(report.totals), missing: soldMissingText(report.totals) },
    { key: 'loss', label: 'Pertes', cost: report.losses.cost, text: costText(report.losses), missing: missingCostText(report.losses.unknownCount, 'perte', 'pertes') },
    { key: 'missing', label: 'Écarts d’inventaire', cost: report.missing.cost, text: costText(report.missing), missing: missingCostText(report.missing.unknownCount, 'écart', 'écarts') },
    { key: 'exit', label: 'Autres sorties', cost: report.exits.cost, text: costText(report.exits), missing: missingCostText(report.exits.unknownCount, 'sortie', 'sorties') },
  ];
  const total = rows.reduce((sum, r) => sum + r.cost, 0);
  return rows.map((r) => ({ ...r, shareBp: shareBasisPoints(r.cost, total) }));
}

// ---- charts -----------------------------------------------------------------------------

export type ProfitPoint = Figures & { key: string; label: string; title: string; stockValue: Millimes; stockUnknown: number };

/** Days, grouped by week or month for long periods. Stock value is the one at the end of each group. */
export function profitPoints(report: ProfitReport, grouping: ChartGrouping): ProfitPoint[] {
  const short = report.days.length <= 7;
  const points = new Map<string, ProfitPoint>();
  for (const d of report.days) {
    const key = grouping === 'week' ? startOfWeek(d.date) : grouping === 'month' ? d.date.slice(0, 7) : d.date;
    let point = points.get(key);
    if (!point) {
      const names =
        grouping === 'week'
          ? { label: formatDayMonth(key), title: `Semaine du ${formatDayMonth(key)}` }
          : grouping === 'month'
            ? { label: monthShortLabel(d.date), title: `${monthShortLabel(d.date)} ${key.slice(0, 4)}` }
            : { label: short ? weekdayShort(d.date) : formatDayMonth(d.date), title: `${weekdayShort(d.date)} ${formatDayMonth(d.date)}` };
      point = { key, ...names, revenue: 0, knownRevenue: 0, cost: 0, stockValue: 0, stockUnknown: 0 };
      points.set(key, point);
    }
    point.revenue += d.revenue;
    point.knownRevenue += d.knownRevenue;
    point.cost += d.cost;
    point.stockValue = d.stockValue;
    point.stockUnknown = d.stockUnknown;
  }
  return [...points.values()];
}

export function monthPoints(report: ProfitReport): ProfitPoint[] {
  return report.months.map((m) => {
    const label = monthShortLabel(`${m.month}-01`);
    return { key: m.month, label, title: `${label} ${m.month.slice(0, 4)}`, revenue: m.revenue, knownRevenue: m.knownRevenue, cost: m.cost, stockValue: 0, stockUnknown: 0 };
  });
}
