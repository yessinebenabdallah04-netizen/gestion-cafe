import { ReportFormatError, type StatsReport } from '@/lib/stats/report';

import {
  cleanCafeName,
  closingExpectation,
  displayCafeName,
  isEmptySummary,
  parseClosing,
  parseClosingList,
  soldCategories,
  soldProducts,
  sortForClosing,
  summaryFromReport,
  topProducts,
  validateCafeName,
} from './closing';

const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, revenue: 0, sales: 0 }));
const rawProducts = [
  { id: 'p1', name: 'Express', category: 'Café', active: true, quantity: 2, revenue: 3000, share_bp: 3077 },
  { id: 'p2', name: 'Citronnade', category: 'Jus', active: true, quantity: 3, revenue: 6750, share_bp: 6923 },
  { id: 'p3', name: 'Thé menthe', category: 'Thé', active: true, quantity: 0, revenue: 0, share_bp: 0 },
];
const rawCategories = [
  { id: 'c1', name: 'Café', quantity: 2, revenue: 3000, share_bp: 3077 },
  { id: 'c2', name: 'Thé', quantity: 0, revenue: 0, share_bp: 0 },
  { id: 'c3', name: 'Jus', quantity: 3, revenue: 6750, share_bp: 6923 },
];

/** A row of daily_closures as PostgREST returns it (select with closure_intact). */
function rawClosing(overrides: Record<string, unknown> = {}, snapshot: Record<string, unknown> = {}) {
  return {
    id: 'k1',
    business_date: '2026-12-09',
    total_revenue_millimes: 9750,
    total_transactions: 2,
    cancelled_transactions: 1,
    total_products_sold: 5,
    average_sale_millimes: 4875,
    closed_at: '2026-12-09T21:30:00+00:00',
    integrity_sha256: 'a'.repeat(64),
    closure_intact: true,
    snapshot: {
      version: 1,
      business_date: '2026-12-09',
      cafe_name: 'Café des Tests',
      totals: { revenue: 9750, sales: 2, items: 5, cancelled: 1 },
      average_sale: 4875,
      products: rawProducts,
      categories: rawCategories,
      hours,
      ...snapshot,
    },
    ...overrides,
  };
}

function report(overrides: Partial<StatsReport> = {}): StatsReport {
  return {
    from: '2026-12-09',
    to: '2026-12-09',
    totals: { revenue: 9750, sales: 2, items: 5, cancelled: 1 },
    previous: { from: '2026-12-08', to: '2026-12-08', revenue: 0, sales: 0, items: 0, cancelled: 0 },
    days: [],
    hours,
    products: rawProducts.map(({ share_bp, ...p }) => ({ ...p, shareBp: share_bp })),
    categories: rawCategories.map(({ share_bp, ...c }) => ({ ...c, shareBp: share_bp })),
    ...overrides,
  };
}

describe('summary to review', () => {
  it('takes every figure from the server report and rounds the average half up', () => {
    const s = summaryFromReport(report(), '  Café des Tests ');
    expect(s.date).toBe('2026-12-09');
    expect(s.cafeName).toBe('Café des Tests');
    expect(s.totals).toEqual({ revenue: 9750, sales: 2, items: 5, cancelled: 1 });
    expect(s.average).toBe(4875);
    expect(
      summaryFromReport(report({ totals: { revenue: 1001, sales: 2, items: 2, cancelled: 0 } }), null).average,
    ).toBe(501);
  });

  it('refuses a report of more than one day', () => {
    expect(() => summaryFromReport(report({ to: '2026-12-10' }), null)).toThrow(ReportFormatError);
  });

  it('sends the reviewed figures with the closing', () => {
    expect(closingExpectation(summaryFromReport(report(), null))).toEqual({
      p_expected_sales: 2,
      p_expected_revenue: 9750,
      p_expected_cancelled: 1,
    });
  });

  it('orders products by revenue, keeps zero-sale products last', () => {
    const s = summaryFromReport(report(), null);
    expect(s.products.map((p) => p.name)).toEqual(['Citronnade', 'Express', 'Thé menthe']);
    expect(soldProducts(s).map((p) => p.name)).toEqual(['Citronnade', 'Express']);
    expect(topProducts(s, 1).map((p) => p.name)).toEqual(['Citronnade']);
    expect(soldCategories(s).map((c) => c.name)).toEqual(['Jus', 'Café']);
    expect(sortForClosing([]).length).toBe(0);
  });

  it('detects a day without any sale', () => {
    const none = { revenue: 0, sales: 0, items: 0, cancelled: 0 };
    expect(isEmptySummary(summaryFromReport(report({ totals: none }), null))).toBe(true);
    // A day with only cancelled sales is not empty: the cancellations are reported.
    expect(isEmptySummary(summaryFromReport(report({ totals: { ...none, cancelled: 1 } }), null))).toBe(false);
  });
});

describe('stored closing', () => {
  it('parses the snapshot and keeps it intact', () => {
    const c = parseClosing(rawClosing());
    expect(c.date).toBe('2026-12-09');
    expect(c.revenue).toBe(9750);
    expect(c.intact).toBe(true);
    expect(c.summary.cafeName).toBe('Café des Tests');
    expect(c.summary.products[0]).toMatchObject({ name: 'Citronnade', quantity: 3, revenue: 6750, shareBp: 6923 });
    expect(c.summary.categories).toHaveLength(3);
  });

  it('accepts bigint amounts sent as strings', () => {
    expect(parseClosing(rawClosing({ total_revenue_millimes: '9750' })).revenue).toBe(9750);
  });

  it('marks a closing whose fingerprint no longer matches as not intact', () => {
    expect(parseClosing(rawClosing({ closure_intact: false })).intact).toBe(false);
    expect(parseClosing(rawClosing({ closure_intact: null })).intact).toBe(false);
  });

  it('marks a closing whose columns disagree with its snapshot as not intact', () => {
    expect(parseClosing(rawClosing({ total_revenue_millimes: 1 })).intact).toBe(false);
    expect(parseClosing(rawClosing({}, { business_date: '2026-12-08' })).intact).toBe(false);
    expect(parseClosing(rawClosing({ average_sale_millimes: 4874 })).intact).toBe(false);
  });

  it('refuses malformed rows', () => {
    expect(() => parseClosing(rawClosing({ snapshot: {} }))).toThrow(ReportFormatError);
    expect(() => parseClosing(rawClosing({ business_date: '2026-02-30' }))).toThrow(ReportFormatError);
    expect(() => parseClosing(rawClosing({ total_transactions: -1 }))).toThrow(ReportFormatError);
    expect(() => parseClosing(rawClosing({ total_revenue_millimes: 1.5 }))).toThrow(ReportFormatError);
    expect(() => parseClosingList({})).toThrow(ReportFormatError);
  });

  it('parses the history list', () => {
    const [{ snapshot: _s, integrity_sha256: _i, closure_intact: _c, ...row }] = [rawClosing()];
    expect(parseClosingList([row])).toEqual([
      {
        id: 'k1',
        date: '2026-12-09',
        revenue: 9750,
        sales: 2,
        cancelled: 1,
        items: 5,
        average: 4875,
        closedAt: '2026-12-09T21:30:00+00:00',
      },
    ]);
  });
});

describe('café name', () => {
  it('trims, and treats blank as no name', () => {
    expect(cleanCafeName('  Le Patio ')).toBe('Le Patio');
    expect(cleanCafeName('   ')).toBeNull();
    expect(cleanCafeName(null)).toBeNull();
    expect(cleanCafeName(12)).toBeNull();
  });

  it('uses the name of the closing, then the current name, then CaféManager', () => {
    expect(displayCafeName({ cafeName: 'Le Patio' }, 'Autre')).toBe('Le Patio');
    expect(displayCafeName({ cafeName: null }, 'Autre')).toBe('Autre');
    expect(displayCafeName({ cafeName: null }, '  ')).toBe('CaféManager');
  });

  it('limits the name to 80 characters', () => {
    expect(validateCafeName('a'.repeat(80))).toBeNull();
    expect(validateCafeName('a'.repeat(81))).toMatch(/80 caractères/);
    expect(validateCafeName('')).toBeNull();
  });
});
