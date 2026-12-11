/**
 * Checks what the sales API sends to Supabase: sales go through the
 * record_sale / cancel_sale functions only, never a direct table write.
 */
import {
  cancelSale,
  fetchFilteredSales,
  fetchHistoryProducts,
  fetchHistorySummary,
  fetchSales,
  findSale,
  isDayClosed,
  recordSale,
} from './api';

const mockCalls: { method: string; args: unknown[] }[] = [];
let mockResult: { data: unknown; error: unknown } = { data: null, error: null };

function mockChain() {
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'order', 'range', 'maybeSingle', 'insert', 'update', 'delete']) {
    chain[method] = (...args: unknown[]) => {
      mockCalls.push({ method, args });
      return chain;
    };
  }
  chain.then = (resolve: (value: unknown) => void) => resolve(mockResult);
  return chain;
}

jest.mock('@/lib/supabase', () => ({
  requireSupabase: () => ({
    rpc: (fn: string, args: unknown) => {
      mockCalls.push({ method: 'rpc', args: [fn, args] });
      // Awaitable, and chainable for rpc(...).select().order().range().
      return mockChain();
    },
    from: (table: string) => {
      mockCalls.push({ method: 'from', args: [table] });
      return mockChain();
    },
  }),
}));

beforeEach(() => {
  mockCalls.length = 0;
  mockResult = { data: null, error: null };
});

describe('sales api', () => {
  const payload = {
    id: 'sale-1',
    sold_at: '2026-12-11T08:15:00.000Z',
    items: [{ id: 'i1', product_id: 'p1', product_name: 'Express', unit_price_millimes: 1500, quantity: 2 }],
  };

  it('records a sale through the record_sale function', async () => {
    mockResult = { data: { id: 'sale-1', sale_number: 1 }, error: null };
    await expect(recordSale(payload)).resolves.toEqual({ id: 'sale-1', sale_number: 1 });
    expect(mockCalls).toEqual([{ method: 'rpc', args: ['record_sale', { p_sale: payload }] }]);
  });

  it('cancels through the cancel_sale function, with an optional reason', async () => {
    mockResult = { data: { id: 'sale-1', status: 'cancelled' }, error: null };
    await cancelSale('sale-1', null);
    await cancelSale('sale-1', 'Erreur de saisie');
    expect(mockCalls.map((c) => c.args)).toEqual([
      ['cancel_sale', { p_sale_id: 'sale-1', p_reason: null }],
      ['cancel_sale', { p_sale_id: 'sale-1', p_reason: 'Erreur de saisie' }],
    ]);
  });

  it('passes database errors through', async () => {
    mockResult = { data: null, error: { code: 'P0001', message: 'La journée du 2026-12-11 est déjà clôturée' } };
    await expect(recordSale(payload)).rejects.toMatchObject({ code: 'P0001' });
  });

  it('reads sales newest first, one page at a time, and never writes the tables', async () => {
    mockResult = { data: [], error: null };
    await fetchSales(50, 50);
    expect(mockCalls.find((c) => c.method === 'from')?.args).toEqual(['sales']);
    expect(mockCalls.find((c) => c.method === 'range')?.args).toEqual([50, 99]);
    expect(mockCalls.find((c) => c.method === 'order')?.args).toEqual(['sold_at', { ascending: false }]);
    expect(mockCalls.some((c) => ['insert', 'update', 'delete'].includes(c.method))).toBe(false);
  });

  it('finds a sale or returns null', async () => {
    mockResult = { data: null, error: null };
    await expect(findSale('missing')).resolves.toBeNull();
    expect(mockCalls.find((c) => c.method === 'eq')?.args).toEqual(['id', 'missing']);
  });
});

describe('history filters api (Phase 9)', () => {
  const params = {
    p_from: '2026-12-01',
    p_to: '2026-12-11',
    p_status: 'validated' as const,
    p_sale_number: null,
    p_product_id: 'p1',
  };

  it('pages the filtered sales through filtered_sales, newest first', async () => {
    mockResult = { data: [{ id: 's1' }], error: null };
    await expect(fetchFilteredSales(params, 50, 50)).resolves.toEqual([{ id: 's1' }]);
    expect(mockCalls[0]).toEqual({ method: 'rpc', args: ['filtered_sales', params] });
    expect(mockCalls.slice(2)).toEqual([
      { method: 'order', args: ['sold_at', { ascending: false }] },
      { method: 'order', args: ['sale_number', { ascending: false }] },
      { method: 'range', args: [50, 99] },
    ]);
    // Never a direct read of every sale.
    expect(mockCalls.some((c) => c.method === 'from')).toBe(false);
  });

  it('reads the summary through sales_history_summary and checks its shape', async () => {
    mockResult = {
      data: { completed: 2, cancelled: 1, revenue: 9000, items: 5, average: 4500, product: { quantity: 3, revenue: 4500 } },
      error: null,
    };
    await expect(fetchHistorySummary(params)).resolves.toEqual({
      completed: 2,
      cancelled: 1,
      revenue: 9000,
      items: 5,
      average: 4500,
      product: { quantity: 3, revenue: 4500 },
    });
    expect(mockCalls[0]).toEqual({ method: 'rpc', args: ['sales_history_summary', params] });
    mockResult = { data: { completed: 'x' }, error: null };
    await expect(fetchHistorySummary(params)).rejects.toThrow();
  });

  it('lists the products of the history, deactivated ones included', async () => {
    mockResult = {
      data: [{ id: 'p3', name: 'Sirop menthe', is_active: false, sold_names: ['Ancien sirop'] }],
      error: null,
    };
    await expect(fetchHistoryProducts()).resolves.toEqual([
      { id: 'p3', name: 'Sirop menthe', active: false, soldNames: ['Ancien sirop'] },
    ]);
    expect(mockCalls[0]).toEqual({ method: 'rpc', args: ['history_products', undefined] });
  });

  it('checks whether a day is closed', async () => {
    mockResult = { data: { id: 'c1' }, error: null };
    await expect(isDayClosed('2026-12-10')).resolves.toBe(true);
    mockResult = { data: null, error: null };
    await expect(isDayClosed('2026-12-11')).resolves.toBe(false);
    expect(mockCalls.filter((c) => c.method === 'from').map((c) => c.args[0])).toEqual(['daily_closures', 'daily_closures']);
  });

  it('passes server errors on', async () => {
    mockResult = { data: null, error: { code: '22023', message: 'Statut invalide' } };
    await expect(fetchFilteredSales(params)).rejects.toEqual({ code: '22023', message: 'Statut invalide' });
  });
});
