import type { Sale } from '@/types/models';

import { addProduct, CART_MESSAGES, EMPTY_CART, setQuantity, type Cart, type SalePayload } from './cart';
import { createCheckout } from './checkout';
import { SALE_MESSAGES } from './messages';

const express = { id: 'p-express', name: 'Express', price_millimes: 1500 };
const cart: Cart = addProduct(EMPTY_CART, express).cart;

/** Fake record_sale: idempotent on the sale id, like the database function. */
function fakeServer() {
  const sales = new Map<string, Sale>();
  const calls: SalePayload[] = [];
  let failNext: 'beforeSaving' | 'afterSaving' | null = null;
  const networkError = () => new TypeError('Failed to fetch');

  async function recordSale(payload: SalePayload): Promise<Sale> {
    calls.push(payload);
    if (failNext === 'beforeSaving') {
      failNext = null;
      throw networkError();
    }
    let sale = sales.get(payload.id);
    if (!sale) {
      const total = payload.items.reduce((sum, i) => sum + i.quantity * i.unit_price_millimes, 0);
      sale = { id: payload.id, sale_number: sales.size + 1, total_millimes: total } as Sale;
      sales.set(payload.id, sale);
    }
    if (failNext === 'afterSaving') {
      // Saved on the server but the answer was lost on the way back.
      failNext = null;
      throw networkError();
    }
    return sale;
  }

  return {
    sales,
    calls,
    failNext: (mode: 'beforeSaving' | 'afterSaving') => {
      failNext = mode;
    },
    recordSale,
    findSale: async (id: string) => sales.get(id) ?? null,
  };
}

function setup() {
  const server = fakeServer();
  let n = 0;
  const checkout = createCheckout({
    recordSale: server.recordSale,
    findSale: server.findSale,
    newId: () => `id-${++n}`,
  });
  return { server, checkout };
}

describe('checkout', () => {
  it('records a sale and returns it', async () => {
    const { server, checkout } = setup();
    const result = await checkout.submit(cart);
    expect(result).toMatchObject({ ok: true, sale: { sale_number: 1, total_millimes: 1500 } });
    expect(server.sales.size).toBe(1);
  });

  it('refuses an empty cart without calling the server', async () => {
    const { server, checkout } = setup();
    expect(await checkout.submit(EMPTY_CART)).toEqual({ ok: false, message: CART_MESSAGES.empty });
    expect(server.calls).toHaveLength(0);
  });

  it('ignores a double tap while the first submit is running', async () => {
    const { server, checkout } = setup();
    const [first, second] = await Promise.all([checkout.submit(cart), checkout.submit(cart)]);
    expect(first.ok).toBe(true);
    expect(second).toEqual({ ok: false, ignored: true });
    expect(server.sales.size).toBe(1);
  });

  it('retries with the same id after a lost answer: one sale only', async () => {
    const { server, checkout } = setup();
    server.failNext('afterSaving');
    const failed = await checkout.submit(cart);
    expect(failed).toEqual({ ok: false, message: SALE_MESSAGES.networkRecord });
    const retried = await checkout.submit(cart);
    expect(retried.ok).toBe(true);
    expect(server.calls.map((c) => c.id)).toEqual([server.calls[0].id, server.calls[0].id]);
    expect(server.sales.size).toBe(1);
  });

  it('retries with the same id when the request never arrived', async () => {
    const { server, checkout } = setup();
    server.failNext('beforeSaving');
    await checkout.submit(cart);
    expect(server.sales.size).toBe(0);
    expect((await checkout.submit(cart)).ok).toBe(true);
    expect(server.sales.size).toBe(1);
  });

  it('after a lost answer and a changed cart, reports the earlier sale instead of recording a second one', async () => {
    const { server, checkout } = setup();
    server.failNext('afterSaving');
    await checkout.submit(cart);
    const changed = setQuantity(cart, 'p-express', 2);
    const result = await checkout.submit(changed);
    expect(result.ok).toBe(false);
    expect('message' in result && result.message).toContain('vente n° 1');
    expect(server.sales.size).toBe(1);
    // Submitting the changed cart again now records it as a new sale.
    expect(await checkout.submit(changed)).toMatchObject({ ok: true, sale: { sale_number: 2, total_millimes: 3000 } });
  });

  it('after a failed attempt that never arrived and a changed cart, records the new cart once', async () => {
    const { server, checkout } = setup();
    server.failNext('beforeSaving');
    await checkout.submit(cart);
    const result = await checkout.submit(setQuantity(cart, 'p-express', 3));
    expect(result).toMatchObject({ ok: true, sale: { total_millimes: 4500 } });
    expect(server.sales.size).toBe(1);
  });

  it('does not keep the id after a refusal by the server', async () => {
    let n = 0;
    const ids: string[] = [];
    const checkout = createCheckout({
      newId: () => `id-${++n}`,
      findSale: async () => null,
      recordSale: async (payload) => {
        ids.push(payload.id);
        if (ids.length === 1) throw { code: 'P0001', message: 'La journée du 2026-12-11 est déjà clôturée' };
        return { id: payload.id, sale_number: 1, total_millimes: 1500 } as Sale;
      },
    });
    expect(await checkout.submit(cart)).toEqual({ ok: false, message: 'La journée du 2026-12-11 est déjà clôturée.' });
    await checkout.submit(cart);
    expect(ids[0]).not.toBe(ids[1]);
  });
});
