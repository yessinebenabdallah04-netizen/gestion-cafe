import type { BusinessDate } from '@/lib/dates';

import { parseJournal, parsePurchases, parseStockReport } from './reports';
import type { StockItem } from './stock';
import { inView, knownStockValue, stockTable } from './table';
import { parseLotPrice, purchaseTotal, validatePurchase, type PurchaseInput } from './validation';

jest.mock('@/lib/supabase', () => ({ requireSupabase: jest.fn() }));

const today = '2026-12-22' as BusinessDate;
const unit = { unit: 'piece', quantityMilli: 0 } as const;
const input = (over: Partial<PurchaseInput> = {}): PurchaseInput => ({
  quantity: '5', priceMode: 'unit', price: '0,600', date: '22/12/2026', supplier: '', reference: '', note: '', ...over,
});

describe('typing a purchase', () => {
  it('keeps the unit price or the exact total, in millimes', () => {
    expect(validatePurchase(input({ supplier: '  Grossiste   Nord ', reference: 'F-12' }), unit, today)).toEqual({
      ok: true,
      values: {
        type: 'entry', quantityMilli: 5_000, reason: null,
        purchase: { cost: { unitMillimes: 600 }, date: '2026-12-22', reference: 'F-12', supplier: 'Grossiste Nord' },
      },
    });
    expect(validatePurchase(input({ priceMode: 'total', price: '10' }), unit, today)).toMatchObject({ values: { purchase: { cost: { totalMillimes: 10_000 } } } });
    expect(purchaseTotal(input(), 'piece')).toBe(3_000);
  });
  it('needs a price, or an explicit "unknown": never a zero', () => {
    for (const price of ['', '0', '-1', 'abc', '1,2345']) {
      expect(validatePurchase(input({ price }), unit, today)).toMatchObject({ ok: false, errors: { price: expect.any(String) } });
    }
    expect(validatePurchase(input({ priceMode: 'unknown', price: '' }), unit, today)).toMatchObject({ ok: true, values: { purchase: { cost: null } } });
    expect(purchaseTotal(input({ priceMode: 'unknown' }), 'piece')).toBeNull();
  });
  it('refuses invalid quantities and future dates', () => {
    for (const quantity of ['', '0', '-2', '1,5']) expect(validatePurchase(input({ quantity }), unit, today).ok).toBe(false);
    expect(validatePurchase(input({ date: '23/12/2026' }), unit, today)).toMatchObject({ errors: { date: expect.stringContaining('futur') } });
    expect(validatePurchase(input({ date: '31/02/2026' }), unit, today)).toMatchObject({ errors: { date: expect.stringContaining('invalide') } });
  });
  it('checks the price given to a lot', () => {
    expect(parseLotPrice('0,550')).toEqual({ ok: true, millimes: 550 });
    for (const text of ['0', '', '99999999']) expect(parseLotPrice(text).ok).toBe(false);
  });
});

describe('stock table', () => {
  const item = (over: Partial<StockItem>): StockItem => ({
    productId: 'a', name: 'Eau', active: true, unit: 'piece', quantityMilli: 5_000, serverMilli: 5_000, minMilli: 0, perSaleMilli: 1_000, purchasePriceMillimes: null, tracking: true, ...over,
  });
  const reportRow = (over: Record<string, unknown>) => ({
    product_id: 'a', name: 'Eau', category_id: 'c', category_name: 'Boissons', active: true, tracking: true, unit: 'piece',
    quantity_milli: 5_000, value: 2_500, unknown_milli: 0, last_type: 'entry', last_at: '2026-12-22T10:00:00Z', consistent: true, ...over,
  });
  const none = { products: [], categories: [] };
  const report = parseStockReport([
    reportRow({}),
    reportRow({ product_id: 'b', name: 'Thé', value: 0, unknown_milli: 4_000 }),
    reportRow({ product_id: 'c', name: 'Libre', tracking: false, unit: null, quantity_milli: null, value: 0, last_type: null, last_at: null }),
    reportRow({ product_id: 'd', name: 'Vieux', active: false, tracking: false, value: 0 }),
  ]);
  const lines = stockTable([item({}), item({ productId: 'b', name: 'Thé', quantityMilli: 0 })], report, none);

  it('puts what to restock first, untracked products last, and hides stopped ones', () => {
    expect(lines.map((l) => [l.name, l.status])).toEqual([['Thé', 'out'], ['Eau', 'available'], ['Libre', 'untracked']]);
  });
  it('filters unknown costs and untracked products', () => {
    expect(lines.filter((l) => inView(l, 'unknown')).map((l) => l.name)).toEqual(['Thé']);
    expect(lines.filter((l) => inView(l, 'untracked')).map((l) => l.name)).toEqual(['Libre']);
    expect(lines.filter((l) => inView(l, 'anomalies'))).toEqual([]);
  });
  it('works offline with the quantities of the device, without inventing a value', () => {
    const catalog = { products: [{ id: 'z', name: 'Libre', is_active: true, category_id: 'c' }], categories: [{ id: 'c', name: 'Boissons' }] };
    expect(stockTable([item({})], null, catalog)).toMatchObject([
      { name: 'Eau', value: null, item: { quantityMilli: 5_000 } },
      { name: 'Libre', category: 'Boissons', status: 'untracked', item: null },
    ]);
    expect(knownStockValue(null)).toBeNull();
    expect(knownStockValue(report)).toBe(2_500);
  });
});

describe('server answers', () => {
  it('keeps unknown costs null', () => {
    const page = parsePurchases({
      count: 1, cancelled_count: 0, cost: 0, unknown_count: 1,
      rows: [{
        id: 'm', seq: 3, product_id: 'a', product_name: 'Eau', category_name: 'Autre', unit: 'piece', day: '2026-12-22', purchase_date: null,
        occurred_at: '2026-12-22T10:00:00Z', supplier: null, reference: null, note: null, quantity_milli: 5_000, unit_cost_millimes: null,
        total_cost_millimes: null, remaining_milli: 5_000, cancelled_milli: 0, net_cost_millimes: 0, unknown_milli: 5_000, cost_corrected: false, status: 'in_stock',
      }],
    });
    expect(page.rows[0]).toMatchObject({ unitCost: null, totalCost: null, unknownMilli: 5_000 });
    expect(() => parsePurchases({ ...page, cancelled_count: 0, unknown_count: 0, rows: [{ status: 'autre' }] })).toThrow();
  });
  it('reads a journal line with its lots', () => {
    const [m] = parseJournal([{
      id: 'm', seq: 4, product_id: 'a', product_name: 'Eau', category_name: 'Autre', type: 'sale', unit: 'piece', quantity_milli: -7_000,
      before_milli: 10_000, after_milli: 3_000, reason: null, occurred_at: 'x', created_at: 'x', sale_number: 8, supplier: null, reference: null,
      purchase_date: null, known_cost: 3_700, unknown_milli: 0, unit_cost: 529, total_cost: 3_700,
      lots: [{ day: '2026-12-21', quantity_milli: -5_000, cost: -2_500, unit_cost: 500, source: 'purchase', reference: null }],
    }]);
    expect(m).toMatchObject({ saleNumber: 8, totalCost: 3_700, lots: [{ quantityMilli: -5_000, cost: 2_500 }] });
  });
});
