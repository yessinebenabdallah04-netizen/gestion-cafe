/** What the stock API sends to Supabase: reads and the server functions only, never a direct write. */
import { fetchMovements, fetchStock, recordMovement, saveStockSettings, stopTracking } from './api';

const mockCalls: { method: string; args: unknown[] }[] = [];
let mockResult: { data: unknown; error: unknown } = { data: null, error: null };

jest.mock('@/lib/supabase', () => {
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'rpc', 'select', 'eq', 'lt', 'order', 'limit', 'insert', 'update', 'delete']) {
    chain[method] = (...args: unknown[]) => {
      mockCalls.push({ method, args });
      return chain;
    };
  }
  // Only a finished query is awaited; the client itself is returned synchronously.
  chain.then = (resolve: (value: unknown) => void) => resolve(mockResult);
  return { requireSupabase: () => chain };
});

beforeEach(() => {
  mockCalls.length = 0;
  mockResult = { data: null, error: null };
});

const argsOf = (method: string) => mockCalls.filter((c) => c.method === method).map((c) => c.args);

it('reads the stock with the current product names', async () => {
  mockResult = { data: [{ product_id: 'p1', quantity_milli: 3000, products: { name: 'Eau', is_active: true } }], error: null };
  expect(await fetchStock()).toEqual([{ product_id: 'p1', quantity_milli: 3000, name: 'Eau', is_active: true }]);
});

it('changes settings and quantities through the server functions only', async () => {
  await saveStockSettings('m1', 'p1', { unit: 'kg', min_milli: 200, per_sale_milli: 7, purchase_price_millimes: null, quantity_milli: 1000 });
  await stopTracking('m2', 'p1');
  expect(argsOf('rpc')).toEqual([
    ['configure_stock', { p: { id: 'm1', product_id: 'p1', tracking: true, unit: 'kg', min_milli: 200, per_sale_milli: 7, purchase_price_millimes: null, quantity_milli: 1000 } }],
    ['configure_stock', { p: { id: 'm2', product_id: 'p1', tracking: false } }],
  ]);
  expect(mockCalls.some((c) => ['insert', 'update', 'delete'].includes(c.method))).toBe(false);
});

it('passes refusals through with their hint', async () => {
  mockResult = { data: null, error: { code: 'P0001', hint: 'stock_conflict', message: 'x' } };
  await expect(
    recordMovement({ id: 'm', product_id: 'p1', type: 'correction', unit: 'kg', quantity_milli: 1, expected_milli: 2, reason: null, occurred_at: '', device_id: 'd' }),
  ).rejects.toMatchObject({ hint: 'stock_conflict' });
});

it('pages the journal from the last movement seen', async () => {
  mockResult = { data: [], error: null };
  await fetchMovements('p1', 42);
  expect(argsOf('eq')).toEqual([['product_id', 'p1']]);
  expect(argsOf('lt')).toEqual([['seq', 42]]);
  expect(argsOf('order')).toEqual([['seq', { ascending: false }]]);
});
