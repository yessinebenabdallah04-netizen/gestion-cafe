/**
 * Checks what the sales API sends to Supabase: sales go through the
 * record_sale / cancel_sale functions only, never a direct table write.
 */
import { cancelSale, fetchSales, findSale, recordSale } from './api';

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
      return Promise.resolve(mockResult);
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
