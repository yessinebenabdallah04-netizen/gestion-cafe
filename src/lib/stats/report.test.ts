import {
  averageSaleMillimes,
  bestSellers,
  chartGrouping,
  chartPoints,
  compareValues,
  computeKpis,
  formatChange,
  formatShare,
  isEmptyReport,
  leastSellers,
  parseStatsReport,
  ReportFormatError,
  sharesOf,
  sortProducts,
  unsoldProducts,
  type StatsReport,
} from './report';

const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, revenue: 0, sales: 0 }));

/** Shaped like the JSON returned by stats_report (snake_case share). */
function rawReport(overrides: Record<string, unknown> = {}) {
  return {
    from: '2026-12-10',
    to: '2026-12-11',
    totals: { revenue: 9750, sales: 2, items: 5, cancelled: 1 },
    previous: { from: '2026-12-08', to: '2026-12-09', revenue: 6000, sales: 1, items: 4, cancelled: 0 },
    days: [
      { date: '2026-12-10', revenue: 5250, sales: 1, items: 3, cancelled: 1 },
      { date: '2026-12-11', revenue: 4500, sales: 1, items: 2, cancelled: 0 },
    ],
    hours: hours.map((h) =>
      h.hour === 9 ? { ...h, revenue: 5250, sales: 1 } : h.hour === 0 ? { ...h, revenue: 4500, sales: 1 } : h,
    ),
    products: [
      { id: 'p2', name: 'Citronnade', category: 'Jus', active: true, quantity: 3, revenue: 6750, share_bp: 6923 },
      { id: 'p1', name: 'Express', category: 'Café', active: true, quantity: 2, revenue: 3000, share_bp: 3077 },
      { id: 'p3', name: 'Thé menthe', category: 'Thé', active: true, quantity: 0, revenue: 0, share_bp: 0 },
      { id: 'p4', name: 'Ancien sirop', category: 'Autre', active: false, quantity: 1, revenue: 0, share_bp: 0 },
    ],
    categories: [
      { id: 'c5', name: 'Jus', quantity: 3, revenue: 6750, share_bp: 6923 },
      { id: 'c1', name: 'Café', quantity: 2, revenue: 3000, share_bp: 3077 },
      { id: 'c3', name: 'Eau', quantity: 0, revenue: 0, share_bp: 0 },
    ],
    ...overrides,
  };
}

const report: StatsReport = parseStatsReport(rawReport());

describe('parseStatsReport', () => {
  it('converts the server answer', () => {
    expect(report.totals).toEqual({ revenue: 9750, sales: 2, items: 5, cancelled: 1 });
    expect(report.previous).toEqual({
      from: '2026-12-08',
      to: '2026-12-09',
      revenue: 6000,
      sales: 1,
      items: 4,
      cancelled: 0,
    });
    expect(report.products[0]).toEqual({
      id: 'p2',
      name: 'Citronnade',
      category: 'Jus',
      active: true,
      quantity: 3,
      revenue: 6750,
      shareBp: 6923,
    });
    expect(report.categories[1].shareBp).toBe(3077);
    expect(report.hours).toHaveLength(24);
  });

  it('accepts big integers sent as strings', () => {
    const r = parseStatsReport(rawReport({ totals: { revenue: '9750', sales: 2, items: 5, cancelled: 1 } }));
    expect(r.totals.revenue).toBe(9750);
  });

  it('refuses fractional, negative or missing amounts (never floating-point money)', () => {
    expect(() => parseStatsReport(rawReport({ totals: { revenue: 97.5, sales: 2, items: 5, cancelled: 1 } }))).toThrow(
      ReportFormatError,
    );
    expect(() => parseStatsReport(rawReport({ totals: { revenue: -1, sales: 2, items: 5, cancelled: 1 } }))).toThrow(
      ReportFormatError,
    );
    expect(() => parseStatsReport(rawReport({ days: null }))).toThrow(ReportFormatError);
    expect(() => parseStatsReport(null)).toThrow(ReportFormatError);
    expect(() =>
      parseStatsReport(
        rawReport({
          products: [{ id: 'x', name: 'X', category: 'Y', active: true, quantity: 1, revenue: '1.5', share_bp: 0 }],
        }),
      ),
    ).toThrow(ReportFormatError);
  });
});

describe('KPIs', () => {
  it('average sale in integer millimes, rounded half up', () => {
    expect(averageSaleMillimes(9750, 2)).toBe(4875);
    expect(averageSaleMillimes(1000, 3)).toBe(333);
    expect(averageSaleMillimes(2000, 3)).toBe(667);
    expect(averageSaleMillimes(5, 2)).toBe(3);
    expect(averageSaleMillimes(0, 0)).toBe(0);
    expect(averageSaleMillimes(1500, 0)).toBe(0);
  });

  it('compares with the previous period', () => {
    expect(compareValues(9750, 6000)).toEqual({ kind: 'up', bp: 6250 });
    expect(compareValues(4500, 5250)).toEqual({ kind: 'down', bp: 1429 });
    expect(compareValues(10, 10)).toEqual({ kind: 'same' });
    expect(compareValues(10, 0)).toEqual({ kind: 'new' });
    expect(compareValues(0, 0)).toEqual({ kind: 'none' });
    expect(compareValues(0, 10)).toEqual({ kind: 'down', bp: 10000 });
  });

  it('formats changes in French', () => {
    expect(formatChange({ kind: 'up', bp: 6250 })).toBe('+62,5 %');
    expect(formatChange({ kind: 'down', bp: 1429 })).toBe('−14,3 %');
    expect(formatChange({ kind: 'up', bp: 10000 })).toBe('+100 %');
    expect(formatChange({ kind: 'same' })).toBe('Stable');
    expect(formatChange({ kind: 'new' })).toBe('Nouveau');
    expect(formatChange({ kind: 'none' })).toBe('—');
  });

  it('formats shares in French', () => {
    expect(formatShare(6923)).toBe('69,23 %');
    expect(formatShare(5290)).toBe('52,9 %');
    expect(formatShare(10000)).toBe('100 %');
    expect(formatShare(5)).toBe('0,05 %');
    expect(formatShare(0)).toBe('0 %');
  });

  it('computes the dashboard figures from validated sales only', () => {
    expect(computeKpis(report)).toEqual({
      revenue: 9750,
      sales: 2,
      items: 5,
      cancelled: 1,
      average: 4875,
      revenueChange: { kind: 'up', bp: 6250 },
      salesChange: { kind: 'up', bp: 10000 },
      averageChange: { kind: 'down', bp: 1875 },
      itemsChange: { kind: 'up', bp: 2500 },
      previousRevenue: 6000,
    });
  });
});

describe('products and categories', () => {
  it('best sellers: largest quantity, sold products only', () => {
    expect(bestSellers(report.products, 3).map((p) => p.name)).toEqual(['Citronnade', 'Express', 'Ancien sirop']);
    expect(bestSellers(report.products, 1).map((p) => p.name)).toEqual(['Citronnade']);
  });

  it('least sellers: active products, zero sales first', () => {
    expect(leastSellers(report.products, 2).map((p) => p.name)).toEqual(['Thé menthe', 'Express']);
    expect(unsoldProducts(report.products).map((p) => p.name)).toEqual(['Thé menthe']);
  });

  it('sorts by quantity or by revenue', () => {
    expect(sortProducts(report.products, 'revenue').map((p) => p.name)).toEqual([
      'Citronnade',
      'Express',
      'Ancien sirop',
      'Thé menthe',
    ]);
    expect(sortProducts(report.products, 'quantity').map((p) => p.name)).toEqual([
      'Citronnade',
      'Express',
      'Ancien sirop',
      'Thé menthe',
    ]);
  });

  it('device shares match the server rule (half up, basis points)', () => {
    expect(sharesOf(report.categories)).toEqual(report.categories.map((c) => c.shareBp));
    expect(sharesOf([{ revenue: 1000 }, { revenue: 2000 }])).toEqual([3333, 6667]);
    expect(sharesOf([{ revenue: 0 }])).toEqual([0]);
  });
});

describe('charts', () => {
  it('chooses the grouping from the period length', () => {
    expect(chartGrouping({ from: '2026-12-11', to: '2026-12-11' })).toBe('hour');
    expect(chartGrouping({ from: '2026-12-05', to: '2026-12-11' })).toBe('day');
    expect(chartGrouping({ from: '2026-11-11', to: '2026-12-11' })).toBe('day');
    expect(chartGrouping({ from: '2026-09-01', to: '2026-12-11' })).toBe('week');
    expect(chartGrouping({ from: '2026-01-01', to: '2026-12-11' })).toBe('month');
  });

  it('hours: opening hours plus any hour with sales', () => {
    const points = chartPoints(report, 'hour');
    expect(points[0]).toEqual({ key: 'h0', label: '0h', title: 'De 0h à 1h', revenue: 4500, sales: 1 });
    expect(points[points.length - 1].label).toBe('22h');
    expect(points.find((p) => p.key === 'h9')?.revenue).toBe(5250);
    const quiet = parseStatsReport(rawReport({ hours }));
    expect(chartPoints(quiet, 'hour').map((p) => p.label)[0]).toBe('7h');
  });

  it('days: weekday labels for a week, dates otherwise', () => {
    expect(chartPoints(report, 'day').map((p) => p.label)).toEqual(['jeu.', 'ven.']);
    expect(chartPoints(report, 'day')[0]).toMatchObject({ title: 'jeu. 10/12', revenue: 5250, sales: 1 });
  });

  it('weeks and months add up the days', () => {
    const days = [
      { date: '2026-11-29', revenue: 1000, sales: 1, items: 1, cancelled: 0 },
      { date: '2026-11-30', revenue: 2000, sales: 2, items: 2, cancelled: 0 },
      { date: '2026-12-06', revenue: 3000, sales: 1, items: 1, cancelled: 1 },
      { date: '2026-12-07', revenue: 4000, sales: 1, items: 1, cancelled: 0 },
    ];
    const r = parseStatsReport(rawReport({ days, from: '2026-11-29', to: '2026-12-07' }));
    expect(chartPoints(r, 'week').map((p) => [p.label, p.revenue, p.sales])).toEqual([
      ['23/11', 1000, 1],
      ['30/11', 5000, 3],
      ['07/12', 4000, 1],
    ]);
    expect(chartPoints(r, 'month').map((p) => [p.label, p.revenue, p.sales])).toEqual([
      ['nov.', 3000, 3],
      ['déc.', 7000, 2],
    ]);
  });

  it('chart totals equal the period totals', () => {
    for (const grouping of ['day', 'week', 'month'] as const) {
      const points = chartPoints(report, grouping);
      expect(points.reduce((s, p) => s + p.revenue, 0)).toBe(report.totals.revenue);
      expect(points.reduce((s, p) => s + p.sales, 0)).toBe(report.totals.sales);
    }
  });

  it('detects an empty period', () => {
    expect(isEmptyReport(report)).toBe(false);
    const empty = parseStatsReport(rawReport({ totals: { revenue: 0, sales: 0, items: 0, cancelled: 0 } }));
    expect(isEmptyReport(empty)).toBe(true);
    const onlyCancelled = parseStatsReport(rawReport({ totals: { revenue: 0, sales: 0, items: 0, cancelled: 2 } }));
    expect(isEmptyReport(onlyCancelled)).toBe(false);
  });
});
