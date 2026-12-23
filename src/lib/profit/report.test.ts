import { costShares, formatMargin, monthPoints, parseProfitReport, profitOf, profitPoints, sortByProfit } from './report';

const figure = (cost: number, unknown = 0) => ({ count: 1, cost, unknown_count: unknown });
const day = (date: string, revenue: number, known: number, cost: number, stock: number) => ({
  date, sales: 1, revenue, known_revenue: known, cost, stock_value: stock, stock_unknown: 0,
});
const raw = {
  from: '2026-12-21',
  to: '2026-12-22',
  totals: { sales: 2, items: 9, known_items: 7, revenue: 9_000, known_revenue: 7_000, cost: 3_700 },
  days: [day('2026-12-21', 7_000, 7_000, 3_700, 1_800), day('2026-12-22', 2_000, 0, 0, 1_200)],
  months: [{ month: '2026-12', revenue: 9_000, known_revenue: 7_000, cost: 3_700 }],
  products: [{ id: 'p', name: 'Eau', category: 'Autre', quantity: 9, known_quantity: 7, revenue: 9_000, known_revenue: 7_000, cost: 3_700 }],
  categories: [],
  purchases: figure(5_500, 1),
  movements: { loss: figure(600), exit: figure(0), adjust_out: figure(300), adjust_in: figure(0, 1) },
};

describe('profit', () => {
  it('is complete when every sale has a known cost', () => {
    expect(profitOf({ revenue: 7_000, knownRevenue: 7_000, cost: 3_700 })).toEqual({
      reliability: 'complete', profit: 3_300, marginBp: 4_714, coveredBp: 10_000, unknownRevenue: 0,
    });
  });
  it('covers only the sales with a known cost, and says so', () => {
    expect(profitOf({ revenue: 9_000, knownRevenue: 7_000, cost: 3_700 })).toMatchObject({ reliability: 'partial', profit: 3_300, unknownRevenue: 2_000 });
  });
  it('is unknown, never the whole revenue, without any cost', () => {
    expect(profitOf({ revenue: 2_000, knownRevenue: 0, cost: 0 })).toMatchObject({ reliability: 'unknown', profit: null, marginBp: null, coveredBp: 0 });
    expect(profitOf({ revenue: 0, knownRevenue: 0, cost: 0 })).toMatchObject({ reliability: 'none', profit: null });
  });
  it('keeps a loss negative and never rounds an incomplete coverage to 100 %', () => {
    expect(profitOf({ revenue: 1_000, knownRevenue: 1_000, cost: 1_500 })).toMatchObject({ profit: -500, marginBp: -5_000 });
    expect(profitOf({ revenue: 10_000_000, knownRevenue: 9_999_999, cost: 1 }).coveredBp).toBe(9_999);
  });
  it('writes margins, unknown included', () => {
    expect(formatMargin(null)).toBe('—');
    expect(formatMargin(-800)).toMatch(/^−8/);
  });
  it('ranks unknown profits last, never as the best', () => {
    const row = (name: string, revenue: number, knownRevenue: number, cost: number) => ({ name, revenue, knownRevenue, cost });
    expect(sortByProfit([row('inconnu', 99_000, 0, 0), row('perte', 100, 100, 200), row('bon', 100, 100, 10)]).map((r) => r.name)).toEqual(['bon', 'perte', 'inconnu']);
  });
});

describe('report', () => {
  const report = parseProfitReport(raw);
  it('reads the server answer', () => {
    expect(report.totals).toEqual({ sales: 2, quantity: 9, knownQuantity: 7, revenue: 9_000, knownRevenue: 7_000, cost: 3_700 });
    expect(report.purchases).toEqual({ count: 1, cost: 5_500, unknownCount: 1 });
    expect(report.missing.cost).toBe(300);
  });
  it('refuses an answer it does not understand', () => {
    expect(() => parseProfitReport({ ...raw, totals: { ...raw.totals, cost: 1.5 } })).toThrow();
    expect(() => parseProfitReport(null)).toThrow();
  });
  it('splits the costs without the purchases, which would count the goods twice', () => {
    expect(costShares(report).map((r) => [r.key, r.cost])).toEqual([['sold', 3_700], ['loss', 600], ['missing', 300], ['exit', 0]]);
  });
  it('groups days and keeps the stock value of the last one', () => {
    expect(profitPoints(report, 'day')).toHaveLength(2);
    expect(profitPoints(report, 'week')).toMatchObject([{ key: '2026-12-21', revenue: 9_000, cost: 3_700, stockValue: 1_200 }]);
    expect(monthPoints(report)).toMatchObject([{ key: '2026-12', revenue: 9_000 }]);
  });
});
