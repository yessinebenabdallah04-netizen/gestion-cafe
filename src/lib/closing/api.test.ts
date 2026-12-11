/**
 * The app reads closings through Row Level Security and closes a day only with
 * the close_day function, sending the figures the owner reviewed. It never
 * writes daily_closures directly.
 */
import { closeDay, fetchClosingDay, fetchClosings, saveCafeName } from './api';
import { summaryFromReport } from './closing';
import { CLOSING_MESSAGES, closingErrorKind, closingErrorMessage } from './messages';

type Call = { op: string; table?: string; args?: unknown };
const mockCalls: Call[] = [];
const mockTables: Record<string, { data: unknown; error: unknown }> = {};
let mockRpc: Record<string, { data: unknown; error: unknown }> = {};

jest.mock('@/lib/supabase', () => {
  function query(table: string) {
    const q = {
      select(cols: string) {
        mockCalls.push({ op: 'select', table, args: cols });
        return q;
      },
      update(values: unknown) {
        mockCalls.push({ op: 'update', table, args: values });
        return q;
      },
      insert() {
        throw new Error('the app never inserts directly');
      },
      delete() {
        throw new Error('the app never deletes');
      },
      eq(col: string, value: unknown) {
        mockCalls.push({ op: 'eq', table, args: [col, value] });
        return q;
      },
      order(col: string, opts: unknown) {
        mockCalls.push({ op: 'order', table, args: [col, opts] });
        return q;
      },
      range(a: number, b: number) {
        mockCalls.push({ op: 'range', table, args: [a, b] });
        return Promise.resolve(mockTables[table]);
      },
      maybeSingle: () => Promise.resolve(mockTables[table]),
      single: () => Promise.resolve(mockTables[table]),
    };
    return q;
  }
  return {
    requireSupabase: () => ({
      rpc: (fn: string, args: unknown) => {
        mockCalls.push({ op: 'rpc', args: { fn, args } });
        return Promise.resolve(mockRpc[fn]);
      },
      from: (table: string) => query(table),
      auth: { getUser: () => Promise.resolve({ data: { user: { id: 'owner-1' } }, error: null }) },
    }),
  };
});

const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, revenue: 0, sales: 0 }));
const statsDay = {
  from: '2026-12-09',
  to: '2026-12-09',
  totals: { revenue: 4500, sales: 1, items: 2, cancelled: 0 },
  previous: { from: '2026-12-08', to: '2026-12-08', revenue: 0, sales: 0, items: 0, cancelled: 0 },
  days: [],
  hours,
  products: [
    { id: 'p1', name: 'Citronnade', category: 'Jus', active: true, quantity: 2, revenue: 4500, share_bp: 10000 },
  ],
  categories: [{ id: 'c1', name: 'Jus', quantity: 2, revenue: 4500, share_bp: 10000 }],
};
const storedRow = {
  id: 'k1',
  business_date: '2026-12-09',
  total_revenue_millimes: 4500,
  total_transactions: 1,
  cancelled_transactions: 0,
  total_products_sold: 2,
  average_sale_millimes: 4500,
  closed_at: '2026-12-09T21:30:00Z',
  integrity_sha256: 'f'.repeat(64),
  closure_intact: true,
  snapshot: {
    business_date: '2026-12-09',
    cafe_name: null,
    totals: statsDay.totals,
    average_sale: 4500,
    products: statsDay.products,
    categories: statsDay.categories,
    hours,
  },
};

beforeEach(() => {
  mockCalls.length = 0;
  mockRpc = { stats_report: { data: statsDay, error: null }, close_day: { data: storedRow, error: null } };
  mockTables.daily_closures = { data: null, error: null };
  mockTables.profiles = { data: { cafe_name: 'Le Patio' }, error: null };
});

describe('closing api', () => {
  it('loads an open day: live figures for one day, the café name, and no closing', async () => {
    const day = await fetchClosingDay('2026-12-09');
    expect(day.status).toBe('open');
    if (day.status !== 'open') return;
    expect(day.summary.totals.revenue).toBe(4500);
    expect(day.summary.cafeName).toBe('Le Patio');
    expect(mockCalls).toContainEqual({
      op: 'rpc',
      args: {
        fn: 'stats_report',
        args: { p_from: '2026-12-09', p_to: '2026-12-09', p_prev_from: null, p_prev_to: null },
      },
    });
    expect(mockCalls).toContainEqual({ op: 'eq', table: 'daily_closures', args: ['business_date', '2026-12-09'] });
    expect(mockCalls.find((c) => c.op === 'select' && c.table === 'daily_closures')?.args).toContain('closure_intact');
  });

  it('shows the stored snapshot of a closed day, not the live figures', async () => {
    mockTables.daily_closures = { data: storedRow, error: null };
    mockRpc.stats_report = {
      data: { ...statsDay, totals: { revenue: 1, sales: 1, items: 1, cancelled: 0 } },
      error: null,
    };
    const day = await fetchClosingDay('2026-12-09');
    expect(day.status).toBe('closed');
    if (day.status !== 'closed') return;
    expect(day.closing.revenue).toBe(4500);
    expect(day.closing.intact).toBe(true);
  });

  it('closes with the reviewed figures, then reads the stored closing back', async () => {
    const summary = summaryFromReport(
      {
        ...statsDay,
        products: [{ ...statsDay.products[0], shareBp: 10000 }],
        categories: [{ ...statsDay.categories[0], shareBp: 10000 }],
      },
      null,
    );
    mockTables.daily_closures = { data: storedRow, error: null };
    const closing = await closeDay(summary);
    expect(mockCalls[0]).toEqual({
      op: 'rpc',
      args: {
        fn: 'close_day',
        args: { p_business_date: '2026-12-09', p_expected_sales: 1, p_expected_revenue: 4500, p_expected_cancelled: 0 },
      },
    });
    expect(closing.intact).toBe(true);
  });

  it('passes a refused closing on to the screen', async () => {
    mockRpc.close_day = { data: null, error: { code: '23505', message: 'La journée du 2026-12-09 est déjà clôturée' } };
    const summary = summaryFromReport({ ...statsDay, products: [], categories: [] }, null);
    await expect(closeDay(summary)).rejects.toMatchObject({ code: '23505' });
  });

  it('lists closings newest first, one page at a time', async () => {
    mockTables.daily_closures = { data: [], error: null };
    await fetchClosings(30, 30);
    expect(mockCalls).toContainEqual({
      op: 'order',
      table: 'daily_closures',
      args: ['business_date', { ascending: false }],
    });
    expect(mockCalls).toContainEqual({ op: 'range', table: 'daily_closures', args: [30, 59] });
  });

  it('saves the café name on the owner profile only, blank as no name', async () => {
    mockTables.profiles = { data: { cafe_name: null }, error: null };
    expect(await saveCafeName('   ')).toBeNull();
    expect(mockCalls).toContainEqual({ op: 'update', table: 'profiles', args: { cafe_name: null } });
    expect(mockCalls).toContainEqual({ op: 'eq', table: 'profiles', args: ['id', 'owner-1'] });
  });
});

describe('closing messages', () => {
  it('recognises a duplicate closing and changed sales', () => {
    expect(closingErrorKind({ code: '23505' })).toBe('alreadyClosed');
    expect(closingErrorKind({ code: 'CM001' })).toBe('changed');
    expect(closingErrorKind(new Error('x'))).toBe('other');
    expect(closingErrorMessage({ code: '23505' }, 'close')).toBe(CLOSING_MESSAGES.alreadyClosed);
    expect(closingErrorMessage({ code: 'CM001' }, 'close')).toBe(CLOSING_MESSAGES.changed);
  });

  it('explains network, session and server rules in French', () => {
    expect(closingErrorMessage(new TypeError('Failed to fetch'), 'close')).toBe(CLOSING_MESSAGES.network);
    expect(closingErrorMessage({ code: '42501' }, 'load')).toBe(CLOSING_MESSAGES.session);
    expect(closingErrorMessage({ code: '22023', message: 'Impossible de clôturer une date future' }, 'close')).toBe(
      'Impossible de clôturer une date future.',
    );
    expect(closingErrorMessage({ code: 'XX000', message: 'internal' }, 'close')).toBe(CLOSING_MESSAGES.close);
    expect(closingErrorMessage(null, 'saveName')).toBe(CLOSING_MESSAGES.saveName);
  });
});
