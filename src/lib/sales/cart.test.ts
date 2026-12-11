import {
  addProduct,
  buildSalePayload,
  CART_MESSAGES,
  cartItemCount,
  cartKey,
  cartLineSubtotal,
  cartTotal,
  EMPTY_CART,
  MAX_LINES,
  MAX_QUANTITY,
  parseQuantity,
  quantityInCart,
  removeLine,
  setQuantity,
  syncCartWithProducts,
  validateCart,
  type Cart,
} from './cart';

const express = { id: 'p-express', name: 'Express', price_millimes: 1500 };
const citron = { id: 'p-citron', name: 'Citronnade', price_millimes: 2250 };
const eau = { id: 'p-eau', name: 'Eau 0.5L', price_millimes: 700 };

function cartOf(...products: (typeof express)[]): Cart {
  return products.reduce<Cart>((cart, p) => addProduct(cart, p).cart, EMPTY_CART);
}

describe('adding products', () => {
  it('adds a new line, then increments it on the next tap', () => {
    const cart = cartOf(express, citron, express);
    expect(cart).toEqual([
      { productId: 'p-express', name: 'Express', unitPriceMillimes: 1500, quantity: 2 },
      { productId: 'p-citron', name: 'Citronnade', unitPriceMillimes: 2250, quantity: 1 },
    ]);
    expect(quantityInCart(cart, 'p-express')).toBe(2);
    expect(quantityInCart(cart, 'p-eau')).toBe(0);
  });

  it('refuses a quantity above 999 on one line', () => {
    const full = setQuantity(cartOf(express), 'p-express', MAX_QUANTITY);
    const result = addProduct(full, express);
    expect(result.error).toBe(CART_MESSAGES.maxQuantity);
    expect(result.cart).toBe(full);
  });

  it('refuses more than 50 different products', () => {
    let cart: Cart = EMPTY_CART;
    for (let i = 0; i < MAX_LINES; i++)
      cart = addProduct(cart, { id: `p${i}`, name: `P${i}`, price_millimes: 100 }).cart;
    const result = addProduct(cart, eau);
    expect(result.error).toBe(CART_MESSAGES.tooManyLines);
    expect(result.cart).toHaveLength(MAX_LINES);
  });
});

describe('quantities', () => {
  it('sets, caps and removes', () => {
    const cart = cartOf(express, citron);
    expect(quantityInCart(setQuantity(cart, 'p-express', 7), 'p-express')).toBe(7);
    expect(quantityInCart(setQuantity(cart, 'p-express', 5000), 'p-express')).toBe(MAX_QUANTITY);
    expect(setQuantity(cart, 'p-express', 0).map((l) => l.productId)).toEqual(['p-citron']);
    expect(setQuantity(cart, 'p-express', 1.5)).toBe(cart);
  });

  it('removes a line', () => {
    expect(removeLine(cartOf(express, citron), 'p-citron').map((l) => l.productId)).toEqual(['p-express']);
  });

  it.each([
    ['1', 1],
    [' 12 ', 12],
    ['999', 999],
    ['0', null],
    ['1000', null],
    ['1.5', null],
    ['-2', null],
    ['abc', null],
    ['', null],
  ])('parses the typed quantity %p as %p', (text, expected) => {
    expect(parseQuantity(text)).toBe(expected);
  });
});

describe('totals in integer millimes', () => {
  it('computes subtotals, total and item count', () => {
    const cart = setQuantity(cartOf(express, citron, eau), 'p-express', 3);
    expect(cartLineSubtotal(cart[0])).toBe(4500);
    expect(cartTotal(cart)).toBe(4500 + 2250 + 700);
    expect(cartItemCount(cart)).toBe(5);
    expect(Number.isInteger(cartTotal(cart))).toBe(true);
    expect(cartTotal(EMPTY_CART)).toBe(0);
  });

  it('never drifts like floating point (0.1 + 0.2 case)', () => {
    const cart = cartOf({ id: 'a', name: 'A', price_millimes: 100 }, { id: 'b', name: 'B', price_millimes: 200 });
    expect(cartTotal(cart)).toBe(300);
  });

  it('rejects a non-integer price instead of computing with it', () => {
    const broken: Cart = [{ productId: 'x', name: 'X', unitPriceMillimes: 1.5, quantity: 1 }];
    expect(() => cartTotal(broken)).toThrow();
    expect(validateCart(broken)).toContain('Prix invalide');
  });
});

describe('validateCart', () => {
  it('requires at least one product and valid quantities', () => {
    expect(validateCart(EMPTY_CART)).toBe(CART_MESSAGES.empty);
    expect(validateCart(cartOf(express))).toBeNull();
    expect(validateCart([{ productId: 'x', name: 'X', unitPriceMillimes: 100, quantity: 0 }])).toBe(
      CART_MESSAGES.invalidQuantity,
    );
    expect(validateCart([{ productId: 'x', name: 'X', unitPriceMillimes: 100, quantity: 1000 }])).toBe(
      CART_MESSAGES.invalidQuantity,
    );
  });
});

describe('cartKey', () => {
  it('is the same for the same content, different when anything changes', () => {
    const a = cartOf(express, citron);
    const b = cartOf(citron, express);
    expect(cartKey(a)).toBe(cartKey(b));
    expect(cartKey(setQuantity(a, 'p-express', 2))).not.toBe(cartKey(a));
    expect(
      cartKey(
        syncCartWithProducts(a, [
          { ...express, price_millimes: 1600, is_active: true },
          { ...citron, is_active: true },
        ]).cart,
      ),
    ).not.toBe(cartKey(a));
  });
});

describe('syncCartWithProducts', () => {
  const catalog = [
    { ...express, is_active: true },
    { ...citron, is_active: true },
  ];

  it('returns the same cart when nothing changed', () => {
    const cart = cartOf(express, citron);
    const result = syncCartWithProducts(cart, catalog);
    expect(result.cart).toBe(cart);
    expect(result.removed).toEqual([]);
  });

  it('uses the current name and price, and drops deleted or deactivated products', () => {
    const cart = cartOf(express, citron, eau);
    const result = syncCartWithProducts(cart, [
      { ...express, name: 'Express serré', price_millimes: 1800, is_active: true },
      { ...citron, is_active: false },
    ]);
    expect(result.cart).toEqual([
      { productId: 'p-express', name: 'Express serré', unitPriceMillimes: 1800, quantity: 1 },
    ]);
    expect(result.removed).toEqual(['Citronnade', 'Eau 0.5L']);
  });
});

describe('buildSalePayload', () => {
  it('sends the device sale id, snapshots and integer millimes', () => {
    let n = 0;
    const payload = buildSalePayload(
      setQuantity(cartOf(express, citron), 'p-express', 2),
      'sale-1',
      new Date('2026-12-11T08:15:00Z'),
      () => `item-${++n}`,
    );
    expect(payload).toEqual({
      id: 'sale-1',
      sold_at: '2026-12-11T08:15:00.000Z',
      items: [
        { id: 'item-1', product_id: 'p-express', product_name: 'Express', unit_price_millimes: 1500, quantity: 2 },
        { id: 'item-2', product_id: 'p-citron', product_name: 'Citronnade', unit_price_millimes: 2250, quantity: 1 },
      ],
    });
    expect(payload).not.toHaveProperty('owner_id');
    expect(payload).not.toHaveProperty('total_millimes');
  });
});
