/**
 * @jest-environment node
 *
 * The provider itself, with the real local database and synchronisation
 * engine: a sale is confirmed whatever happens to the stock download.
 */
import { act } from 'react';
import { createRoot, type Root } from 'test-renderer'; // installed with jest-expo

import type { Cart, SalePayload } from '@/lib/sales/cart';
import type { StockRow } from '@/lib/stock/api';

import { OfflineProvider, useOffline } from './OfflineProvider';

let mockId = 0;
let mockStock: () => Promise<StockRow[]>;
const mockSales: SalePayload[] = [];
let mockHoldSale: Promise<void> | null = null;

jest.mock('expo-crypto', () => ({ randomUUID: () => `id-${++mockId}` }));
jest.mock('expo-network', () => ({
  getNetworkStateAsync: () => Promise.resolve({ isConnected: true, isInternetReachable: true }),
  addNetworkStateListener: () => ({ remove: () => undefined }),
}));
jest.mock('@/lib/auth/AuthProvider', () => {
  const session = { user: { id: 'owner-1' } };
  return { useAuth: () => ({ session }) };
});
jest.mock('./expoDb', () => ({ openLocalDb: () => jest.requireActual('./testDb').openTestDb() }));
jest.mock('@/lib/stock/api', () => ({ fetchStock: () => mockStock(), recordMovement: jest.fn() }));
jest.mock('@/lib/sales/api', () => ({
  recordSale: async (payload: SalePayload) => {
    mockSales.push(payload);
    await mockHoldSale;
    return {
      id: payload.id,
      sale_number: mockSales.length,
      business_date: '2026-12-21',
      total_millimes: payload.items.reduce((t, i) => t + i.quantity * i.unit_price_millimes, 0),
    };
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const stalled = () => new Promise<never>(() => undefined);
const row = (quantity: number): StockRow => ({
  product_id: 'eau',
  name: 'Eau',
  is_active: true,
  tracking: true,
  unit: 'bottle',
  quantity_milli: quantity * 1000,
  min_milli: 0,
  per_sale_milli: 1000,
  purchase_price_millimes: null,
});
const cartOf = (productId: string, quantity: number): Cart => [
  { productId, name: productId, unitPriceMillimes: 1000, quantity },
];

let root: Root;
let offline: ReturnType<typeof useOffline>;
function Probe() {
  const value = useOffline();
  // eslint-disable-next-line react-hooks/globals -- the test reads the context from outside React
  offline = value;
  return null;
}

async function until(condition: () => boolean) {
  for (let i = 0; i < 100 && !condition(); i++) await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  expect(condition()).toBe(true);
}

/** Resolves with the result, or 'blocked' when the screen would still be waiting. */
async function outcome<T>(result: Promise<T>): Promise<T | 'blocked'> {
  let value: T | 'blocked' = 'blocked';
  await act(async () => {
    value = await Promise.race([result, new Promise<'blocked'>((resolve) => setTimeout(() => resolve('blocked'), 1_000))]);
  });
  return value;
}

async function start(stock: () => Promise<StockRow[]>) {
  mockStock = stock;
  root = createRoot();
  await act(async () => root.render(<OfflineProvider><Probe /></OfflineProvider>));
  await until(() => offline.ready);
}

beforeEach(() => {
  mockSales.length = 0;
  mockHoldSale = null;
});
afterEach(() => act(async () => root.unmount()));

it('confirms a sale the server accepted while the stock download never answers', async () => {
  await start(stalled);
  expect(await outcome(offline.recordSale(cartOf('croissant', 2)))).toMatchObject({ ok: true, state: 'synced' });
  expect(mockSales).toHaveLength(1);
});

it('deducts the sale from the known stock while the new copy is awaited, and still refuses a shortage', async () => {
  await start(async () => [row(3)]);
  await until(() => offline.stock.items.length === 1);
  mockStock = stalled;
  expect(await outcome(offline.recordSale(cartOf('eau', 2)))).toMatchObject({ ok: true, state: 'synced' });
  await until(() => offline.stock.items[0].quantityMilli === 1000);
  mockStock = () => Promise.reject(Object.assign(new Error('Délai dépassé'), { name: 'AbortError' }));
  const refused = await outcome(offline.recordSale(cartOf('eau', 2)));
  expect(refused).toMatchObject({ ok: false, message: expect.stringContaining('Stock insuffisant') });
  expect(mockSales).toHaveLength(1);
  expect(offline.localSales).toHaveLength(1);
});

it('records one sale when the same cart is confirmed twice', async () => {
  await start(async () => []);
  let release = () => {};
  mockHoldSale = new Promise((resolve) => (release = resolve));
  const cart = cartOf('croissant', 1);
  const first = offline.recordSale(cart);
  const second = offline.recordSale(cart);
  release();
  const results = await outcome(Promise.all([first, second]));
  expect(results).toMatchObject([{ state: 'synced' }, { state: 'synced' }]);
  expect(mockSales).toHaveLength(1);
  // The same products sold again later are a new sale.
  expect(await outcome(offline.recordSale(cart))).toMatchObject({ state: 'synced' });
  expect(mockSales).toHaveLength(2);
});
