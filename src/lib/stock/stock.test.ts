import { formatChange, formatMilli, formatQuantity, parseQuantityToMilli, stockValue } from './quantity';
import {
  alertStates,
  applyOperations,
  needsAttention,
  newAlerts,
  sellableQuantity,
  shortageMessage,
  stockStatus,
  summarizeStock,
  type StockItem,
} from './stock';
import { stockErrorMessage, STOCK_MESSAGES } from './messages';
import { needsCount, validateMovement, validateSettings } from './validation';

const item = (over: Partial<StockItem> = {}): StockItem => {
  const quantity = over.quantityMilli ?? over.serverMilli ?? 10_000;
  return {
    productId: 'p1',
    name: 'Eau',
    active: true,
    tracking: true,
    unit: 'bottle',
    quantityMilli: quantity,
    serverMilli: quantity,
    minMilli: 3_000,
    perSaleMilli: 1_000,
    purchasePriceMillimes: 450,
    ...over,
  };
};

describe('quantities', () => {
  it('parses typed quantities to exact thousandths', () => {
    expect(parseQuantityToMilli('12', 'piece')).toBe(12_000);
    expect(parseQuantityToMilli(' 1 250 ', 'g')).toBe(1_250_000);
    expect(parseQuantityToMilli('0,007', 'kg')).toBe(7);
    expect(parseQuantityToMilli('2.5', 'l')).toBe(2_500);
    expect(parseQuantityToMilli('1,1', 'kg')).toBe(1_100); // 1.1 * 1000 is not exact in floating point
  });
  it('refuses what is not a quantity of that unit', () => {
    expect(parseQuantityToMilli('1,5', 'bottle')).toBeNull();
    expect(parseQuantityToMilli('2,0', 'bottle')).toBe(2_000);
    for (const text of ['', '-1', 'abc', '1,2345', '1e3', '1234567']) expect(parseQuantityToMilli(text, 'kg')).toBeNull();
  });
  it('shows quantities in French', () => {
    expect(formatMilli(1_500)).toBe('1,5');
    expect(formatMilli(1_234_000)).toBe('1 234');
    expect(formatQuantity(1_000, 'piece')).toBe('1 pièce');
    expect(formatQuantity(3_000, 'piece')).toBe('3 pièces');
    expect(formatQuantity(0, 'bottle')).toBe('0 bouteille');
    expect(formatQuantity(7, 'kg')).toBe('0,007 kg');
    expect(formatChange(-2_000, 'box')).toBe('−2 cartons');
    expect(formatChange(2_500, 'l')).toBe('+2,5 L');
  });
  it('values the stock in millimes, rounded half up, without overflow', () => {
    expect(stockValue(12_000, 450)).toBe(5_400);
    expect(stockValue(1, 500)).toBe(1); // 0.5 millime
    expect(stockValue(1, 499)).toBe(0);
    expect(stockValue(999_999_000, 9_000_000)).toBe(8_999_991_000_000);
  });
});

describe('status, alerts and figures', () => {
  it('is low at the minimum, out when one more sale is impossible', () => {
    expect(stockStatus(item({ quantityMilli: 4_000 }))).toBe('available');
    expect(stockStatus(item({ quantityMilli: 3_000 }))).toBe('low');
    expect(stockStatus(item({ quantityMilli: 0 }))).toBe('out');
    expect(stockStatus(item({ unit: 'g', quantityMilli: 6_000, minMilli: 0, perSaleMilli: 7_000 }))).toBe('out');
    expect(stockStatus(item({ quantityMilli: 1_000, minMilli: 0 }))).toBe('available');
  });
  it('lists what to restock: out first, no paused or deactivated product', () => {
    const items = [
      item({ productId: 'low', name: 'B', quantityMilli: 2_000 }),
      item({ productId: 'ok', name: 'A' }),
      item({ productId: 'out', name: 'C', quantityMilli: 0 }),
      item({ productId: 'paused', quantityMilli: 0, tracking: false }),
      item({ productId: 'inactive', quantityMilli: 0, active: false }),
    ];
    expect(needsAttention(items).map((i) => i.productId)).toEqual(['out', 'low']);
  });
  it('counts tracked products and values only those with a purchase price', () => {
    const items = [
      item({ productId: 'a', quantityMilli: 10_000 }),
      item({ productId: 'b', quantityMilli: 2_000, purchasePriceMillimes: null }),
      item({ productId: 'c', quantityMilli: 0 }),
      item({ productId: 'd', tracking: false, quantityMilli: 50_000 }),
    ];
    expect(summarizeStock(items)).toEqual({ tracked: 3, low: 1, out: 1, valueMillimes: 4_500, withoutPrice: 1 });
  });
  it('announces a condition once, and again only when it gets worse or comes back', () => {
    const at = (quantityMilli: number) => alertStates([item({ quantityMilli })]);
    expect(newAlerts({}, at(10_000))).toEqual({ low: 0, out: 0 });
    expect(newAlerts({}, at(3_000))).toEqual({ low: 1, out: 0 });
    expect(newAlerts(at(3_000), at(2_000))).toEqual({ low: 0, out: 0 }); // still low
    expect(newAlerts(at(2_000), at(0))).toEqual({ low: 0, out: 1 });
    expect(newAlerts(at(0), at(2_000))).toEqual({ low: 0, out: 0 }); // partly restocked
    expect(newAlerts(at(10_000), at(2_000))).toEqual({ low: 1, out: 0 }); // restocked, then low again
  });
});

describe('sale check', () => {
  it('limits tracked products only', () => {
    const items = [item({ quantityMilli: 2_000 }), item({ productId: 'free', tracking: false, quantityMilli: 0 })];
    expect(shortageMessage([{ productId: 'p1', quantity: 2 }], items)).toBeNull();
    expect(shortageMessage([{ productId: 'p1', quantity: 3 }], items)).toBe(
      'Stock insuffisant : « Eau » (disponible : 2 bouteilles, nécessaire : 3 bouteilles).',
    );
    expect(shortageMessage([{ productId: 'free', quantity: 999 }, { productId: 'unknown', quantity: 999 }], items)).toBeNull();
  });
  it('uses the quantity consumed by each sale', () => {
    const coffee = item({ unit: 'kg', quantityMilli: 20, perSaleMilli: 7 });
    expect(sellableQuantity(coffee)).toBe(2);
    expect(shortageMessage([{ productId: 'p1', quantity: 3 }], [coffee])).toContain('disponible : 0,02 kg, nécessaire : 0,021 kg');
    expect(sellableQuantity(item({ tracking: false }))).toBeNull();
    expect(sellableQuantity(undefined)).toBeNull();
  });
});

describe('waiting operations', () => {
  it('applies them in order to the server quantity', () => {
    const [result] = applyOperations(
      [item({ serverMilli: 10_000 })],
      [
        { kind: 'sale', lines: [{ productId: 'p1', quantity: 4 }] },
        { kind: 'entry', productId: 'p1', quantityMilli: 2_000 },
        { kind: 'correction', productId: 'p1', quantityMilli: 5_000 },
        { kind: 'exit', productId: 'p1', quantityMilli: 1_000 },
      ],
    );
    expect(result).toMatchObject({ quantityMilli: 4_000, serverMilli: 10_000 });
  });
  it('ignores untracked products and never goes below zero', () => {
    const items = [item({ serverMilli: 1_000 }), item({ productId: 'free', tracking: false, serverMilli: 7_000 })];
    const result = applyOperations(items, [
      { kind: 'sale', lines: [{ productId: 'p1', quantity: 3 }, { productId: 'free', quantity: 3 }, { productId: 'x', quantity: 1 }] },
    ]);
    expect(result.map((i) => i.quantityMilli)).toEqual([0, 7_000]);
  });
});

describe('forms', () => {
  it('checks manual movements against the displayed stock', () => {
    const stock = item({ quantityMilli: 5_000 });
    expect(validateMovement({ type: 'entry', quantity: '6', reason: '' }, stock)).toEqual({
      ok: true,
      values: { type: 'entry', quantityMilli: 6_000, reason: null },
    });
    expect(validateMovement({ type: 'exit', quantity: '6', reason: 'Casse' }, stock)).toMatchObject({
      errors: { quantity: 'Stock insuffisant (disponible : 5 bouteilles).' },
    });
    expect(validateMovement({ type: 'exit', quantity: '1', reason: ' ' }, stock)).toMatchObject({ errors: { reason: 'Indiquez le motif.' } });
    expect(validateMovement({ type: 'entry', quantity: '0', reason: '' }, stock).ok).toBe(false);
    expect(validateMovement({ type: 'correction', quantity: '0', reason: 'Inventaire' }, stock).ok).toBe(true);
    expect(validateMovement({ type: 'correction', quantity: '5', reason: 'Inventaire' }, stock).ok).toBe(false);
  });
  it('never guesses a quantity: a count is required to start, restart or change unit', () => {
    const input = { unit: 'bottle' as const, quantity: '', min: '', perSale: '1', purchasePrice: '' };
    expect(needsCount(null, 'bottle')).toBe(true);
    expect(needsCount(item({ tracking: false }), 'bottle')).toBe(true);
    expect(needsCount(item(), 'box')).toBe(true);
    expect(needsCount(item(), 'bottle')).toBe(false);
    expect(validateSettings(input, null)).toMatchObject({ ok: false, errors: { quantity: expect.stringContaining('Comptez') } });
    expect(validateSettings({ ...input, quantity: '0' }, null)).toEqual({
      ok: true,
      values: { unit: 'bottle', min_milli: 0, per_sale_milli: 1_000, purchase_price_millimes: null, quantity_milli: 0 },
    });
    // Already tracked: a quantity left in the form is never sent.
    expect(validateSettings({ ...input, quantity: '99', min: '4', purchasePrice: '0.450' }, item())).toEqual({
      ok: true,
      values: { unit: 'bottle', min_milli: 4_000, per_sale_milli: 1_000, purchase_price_millimes: 450, quantity_milli: null },
    });
  });
  it('reports invalid settings', () => {
    expect(
      validateSettings({ unit: 'piece', quantity: '1,5', min: 'x', perSale: '0', purchasePrice: 'abc' }, null),
    ).toMatchObject({ ok: false, errors: { quantity: expect.any(String), min: expect.any(String), perSale: expect.any(String), purchasePrice: expect.any(String) } });
  });
});

describe('server errors in French', () => {
  it('shows our own messages, never technical ones', () => {
    expect(stockErrorMessage({ code: '22023', message: 'Indiquez la quantité comptée' })).toBe('Indiquez la quantité comptée.');
    expect(stockErrorMessage({ code: 'PGRST205', message: "Could not find the table 'public.product_stock'" })).toBe(STOCK_MESSAGES.notInstalled);
    expect(stockErrorMessage({ code: 'XX000', message: 'internal error' })).toBe(STOCK_MESSAGES.unknown);
    expect(stockErrorMessage(new TypeError('Failed to fetch'))).toBe(STOCK_MESSAGES.network);
    expect(stockErrorMessage({ code: '42501' })).toBe(STOCK_MESSAGES.session);
  });
});
