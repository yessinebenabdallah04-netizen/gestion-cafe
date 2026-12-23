/**
 * @jest-environment node
 *
 * Offline stock (Phase 14): the real local SQLite schema and synchronisation
 * engine, against a server that follows the rules of the SQL functions (those
 * are tested on PostgreSQL itself in supabase/tests/stock_test.sql).
 */
import { DatabaseSync } from 'node:sqlite';

import type { MovementPayload, StockRow } from '@/lib/stock/api';
import type { ManualMovementType, Purchase } from '@/lib/stock/validation';

import { STOCK_INSUFFICIENT } from './classify';
import { migrate, MIGRATIONS, SCHEMA_VERSION } from './schema';
import { createSqlDb, type SqlValue } from './sqlDb';
import * as stockStore from './stockStore';
import * as store from './store';
import { createSyncEngine, type ServerSale } from './sync';
import { openTestDb, type TestDb } from './testDb';

const OWNER = 'owner-1';
let clock = new Date('2026-12-15T10:00:00Z');
const now = () => clock;
const tick = (ms = 1_000) => (clock = new Date(clock.getTime() + ms));
let n = 0;
const uid = () => `id-${++n}`;

const row = (id: string, quantity: number, over: Partial<StockRow> = {}): StockRow => ({
  product_id: id,
  name: id === 'eau' ? 'Eau' : 'Café',
  is_active: true,
  tracking: true,
  unit: 'bottle',
  quantity_milli: quantity * 1000,
  min_milli: 2_000,
  per_sale_milli: 1_000,
  purchase_price_millimes: null,
  ...over,
});

function fakeServer(rows: StockRow[]) {
  const stock = new Map(rows.map((r) => [r.product_id, { ...r }]));
  const sales = new Map<string, ServerSale>();
  const journal: { id: string; type: string; product: string; change: number }[] = [];
  const received: string[] = [];
  const payloads: MovementPayload[] = [];
  const failures: unknown[] = [];
  let loseAnswer = false;

  function answer<T>(value: T): Promise<T> {
    if (!loseAnswer) return Promise.resolve(value);
    loseAnswer = false;
    return new Promise<T>(() => undefined);
  }
  async function recordSale(payload: ReturnType<typeof store.payloadOf>): Promise<ServerSale> {
    received.push(payload.id);
    const failure = failures.shift();
    if (failure) throw failure;
    const existing = sales.get(payload.id);
    if (existing) return existing;
    const tracked = payload.items.filter((i) => stock.get(i.product_id)?.tracking);
    for (const i of tracked) {
      const s = stock.get(i.product_id)!;
      if (s.quantity_milli < i.quantity * s.per_sale_milli) {
        throw { code: 'P0001', hint: 'stock_insufficient', message: `Stock insuffisant : « ${s.name} »` };
      }
    }
    for (const i of tracked) {
      const s = stock.get(i.product_id)!;
      s.quantity_milli -= i.quantity * s.per_sale_milli;
      journal.push({ id: payload.id, type: 'sale', product: i.product_id, change: -i.quantity * s.per_sale_milli });
    }
    const sale = {
      id: payload.id,
      sale_number: sales.size + 1,
      business_date: payload.sold_at.slice(0, 10),
      total_millimes: payload.items.reduce((t, i) => t + i.quantity * i.unit_price_millimes, 0),
    };
    sales.set(payload.id, sale);
    return answer(sale);
  }
  async function recordMovement(m: MovementPayload): Promise<{ id: string }> {
    received.push(m.id);
    payloads.push(m);
    const failure = failures.shift();
    if (failure) throw failure;
    if (journal.some((j) => j.id === m.id)) return { id: m.id };
    const s = stock.get(m.product_id)!;
    if ((m.type === 'exit' || m.type === 'loss') && s.quantity_milli < m.quantity_milli) {
      throw { code: 'P0001', hint: 'stock_insufficient', message: `Stock insuffisant pour « ${s.name} »` };
    }
    if (m.type === 'correction' && m.expected_milli !== s.quantity_milli) {
      throw { code: 'P0001', hint: 'stock_conflict', message: `Le stock de « ${s.name} » a changé depuis votre comptage` };
    }
    const change =
      m.type === 'entry' ? m.quantity_milli : m.type === 'exit' || m.type === 'loss' ? -m.quantity_milli : m.quantity_milli - s.quantity_milli;
    s.quantity_milli += change;
    journal.push({ id: m.id, type: m.type, product: m.product_id, change });
    return answer({ id: m.id });
  }
  return {
    recordSale,
    recordMovement,
    sales,
    journal,
    received,
    payloads,
    failures,
    loseNextAnswer: () => (loseAnswer = true),
    rows: () => [...stock.values()].map((r) => ({ ...r })),
    quantity: (id: string) => stock.get(id)!.quantity_milli / 1000,
    /** A change made elsewhere (another device, the dashboard). */
    change: (id: string, by: number) => (stock.get(id)!.quantity_milli += by * 1000),
  };
}

async function setup(rows: StockRow[]) {
  const db = await openTestDb();
  const server = fakeServer(rows);
  const engine = createSyncEngine({ db, recordSale: server.recordSale, recordMovement: server.recordMovement, now, timeoutMs: 50 });
  const download = async () => save(db, server.rows());
  await download();
  return { db, server, engine, download, sync: (manual = true) => (tick(), engine.sync(OWNER, { manual })) };
}

/** A complete download: started, answered, stored. */
async function save(db: TestDb, rows: StockRow[]) {
  const order = await stockStore.beginStockDownload(db);
  await stockStore.saveStock(db, OWNER, rows, order, tick());
}

function sell(db: TestDb, lines: [string, number][]) {
  tick();
  return store.enqueueSale(db, {
    ownerId: OWNER,
    deviceId: 'dev-1',
    payload: {
      id: uid(),
      sold_at: clock.toISOString(),
      items: lines.map(([product_id, quantity]) => ({ id: uid(), product_id, product_name: product_id, unit_price_millimes: 1000, quantity })),
    },
    now: clock,
  });
}

const known = async (db: TestDb, id: string) => (await stockStore.loadStock(db, OWNER))!.items.find((i) => i.productId === id)!;
const quantity = async (db: TestDb, id: string) => (await known(db, id)).quantityMilli / 1000;

async function move(db: TestDb, productId: string, type: ManualMovementType, amount: number, seen?: number, purchase?: Purchase) {
  const item = await known(db, productId);
  tick();
  return stockStore.enqueueMovement(db, {
    id: uid(),
    ownerId: OWNER,
    deviceId: 'dev-1',
    productId,
    values: { type, quantityMilli: amount * 1000, reason: 'Test', purchase },
    seen: { unit: item.unit, quantityMilli: seen === undefined ? item.quantityMilli : seen * 1000 },
    now: clock,
  });
}

beforeEach(() => {
  clock = new Date('2026-12-15T10:00:00Z');
});

describe('stock known on the device', () => {
  it('counts waiting sales and movements, then the server copy replaces them without counting twice', async () => {
    const { db, server, download, sync } = await setup([row('eau', 10)]);
    await sell(db, [['eau', 3]]);
    await move(db, 'eau', 'entry', 6);
    await move(db, 'eau', 'exit', 1);
    expect(await quantity(db, 'eau')).toBe(12);
    expect(server.quantity('eau')).toBe(10); // nothing sent yet

    expect(await sync()).toMatchObject({ synced: 1, movementsSynced: 2, movementsRejected: 0 });
    expect(server.quantity('eau')).toBe(12);
    expect(await quantity(db, 'eau')).toBe(12); // old copy + synchronised operations
    await download();
    expect(await quantity(db, 'eau')).toBe(12); // fresh copy, operations included in it
  });

  it('ignores a download that started before the one already stored', async () => {
    const { db } = await setup([row('eau', 10)]);
    const slowRequest = await stockStore.beginStockDownload(db);
    await save(db, [row('eau', 4)]);
    await stockStore.saveStock(db, OWNER, [row('eau', 10)], slowRequest, tick());
    expect(await quantity(db, 'eau')).toBe(4);
  });

  it('accepts the latest copy after a clock that was ahead is corrected', async () => {
    const { db } = await setup([row('eau', 10)]);
    clock = new Date('2026-12-25T10:00:00Z'); // four days ahead
    await save(db, [row('eau', 9)]);
    clock = new Date('2026-12-15T11:00:00Z');
    await save(db, [row('eau', 3)]);
    expect(await quantity(db, 'eau')).toBe(3);
  });

  it.each([
    ['back', '2026-12-10T10:00:00Z'],
    ['forward', '2026-12-30T10:00:00Z'],
  ])('counts each operation once when the clock jumps %s around the synchronisation', async (_, jump) => {
    const { db, server, download, sync } = await setup([row('eau', 10)]);
    await sell(db, [['eau', 4]]);
    clock = new Date(jump);
    await move(db, 'eau', 'entry', 1);
    await sync();
    expect(server.quantity('eau')).toBe(7);
    expect(await quantity(db, 'eau')).toBe(7); // old copy plus both operations
    clock = new Date('2026-12-15T10:30:00Z');
    await download();
    expect(await quantity(db, 'eau')).toBe(7); // new copy, which includes them
    expect(server.journal.map((j) => j.type)).toEqual(['sale', 'entry']); // sent in the order they were made
  });

  it('does not count an operation twice when it is confirmed during a download', async () => {
    const { db, server, download, sync } = await setup([row('eau', 10)]);
    await sell(db, [['eau', 4]]);
    const order = await stockStore.beginStockDownload(db);
    await sync();
    await stockStore.saveStock(db, OWNER, server.rows(), order, tick()); // this answer already includes the sale
    expect(await quantity(db, 'eau')).toBe(6);
    await download();
    expect(await quantity(db, 'eau')).toBe(6);
  });

  it('keeps owners apart and refuses an invalid copy', async () => {
    const { db } = await setup([row('eau', 10)]);
    expect(await stockStore.loadStock(db, 'owner-2')).toBeNull();
    await expect(save(db, [row('eau', -1)])).rejects.toThrow('Stock invalide');
    expect(await quantity(db, 'eau')).toBe(10);
  });
});

describe('sales and stock offline', () => {
  it('refuses a sale above the known stock, waiting sales included, and saves nothing', async () => {
    const { db } = await setup([row('eau', 5), row('cafe', 10)]);
    await sell(db, [['eau', 3]]);
    await expect(sell(db, [['cafe', 1], ['eau', 3]])).rejects.toBeInstanceOf(store.StockShortageError);
    expect((await store.queueCounts(db, OWNER)).pending).toBe(1);
    expect(await quantity(db, 'cafe')).toBe(10);
    await sell(db, [['eau', 2]]);
    expect(await quantity(db, 'eau')).toBe(0);
  });

  it('does not limit untracked products, nor a device that never downloaded the stock', async () => {
    const { db } = await setup([row('eau', 0, { tracking: false })]);
    await sell(db, [['eau', 999], ['autre', 999]]);
    expect(await quantity(db, 'eau')).toBe(0);
    const fresh = await openTestDb();
    await sell(fresh, [['eau', 999]]);
    expect((await store.queueCounts(fresh, OWNER)).pending).toBe(1);
  });

  it('keeps a sale the server refuses for lack of stock, and sends it again after restocking, once', async () => {
    const { db, server, download, sync } = await setup([row('eau', 5)]);
    const sale = await sell(db, [['eau', 4]]);
    server.change('eau', -3); // sold on another device meanwhile
    expect(await sync()).toMatchObject({ synced: 0, rejected: 1 });
    const refused = (await store.getLocalSale(db, sale.id))!;
    expect(refused).toMatchObject({ status: 'rejected', lastErrorCode: STOCK_INSUFFICIENT, totalMillimes: 4000 });
    expect(refused.lastErrorMessage).toContain('renvoyez-la');
    expect(server.quantity('eau')).toBe(2);
    await download();
    expect(await quantity(db, 'eau')).toBe(2); // a refused sale is not deducted

    // Never sent again by itself, and not before the stock allows it.
    await sync();
    expect(server.received).toEqual([sale.id]);
    await expect(store.requeueSale(db, OWNER, sale.id)).rejects.toThrow('Stock insuffisant');

    // The entry was recorded after the sale, but reaches the server before the resent sale.
    const entry = await move(db, 'eau', 'entry', 6);
    await store.requeueSale(db, OWNER, sale.id);
    expect(await sync()).toMatchObject({ synced: 1, movementsSynced: 1 });
    expect(server.received).toEqual([sale.id, entry.id, sale.id]);
    expect(server.quantity('eau')).toBe(4);
    expect(server.sales.size).toBe(1);
    await expect(store.requeueSale(db, OWNER, sale.id)).rejects.toThrow('ne peut pas être renvoyée');
  });

  it('never resends a sale refused for another reason', async () => {
    const { db, server, sync } = await setup([row('eau', 5)]);
    const sale = await sell(db, [['eau', 1]]);
    server.failures.push({ code: 'P0001', message: 'La journée du 2026-12-15 est déjà clôturée' });
    await sync();
    await expect(store.requeueSale(db, OWNER, sale.id)).rejects.toThrow('ne peut pas être renvoyée');
  });
});

describe('synchronisation of movements', () => {
  it('sends sales and movements in the order they were made', async () => {
    const { db, server, sync } = await setup([row('eau', 2)]);
    const a = await sell(db, [['eau', 2]]);
    const b = await move(db, 'eau', 'entry', 5);
    const c = await sell(db, [['eau', 5]]); // possible only thanks to the entry
    const d = await move(db, 'eau', 'entry', 1);
    expect([a.seq, b.seq, c.seq, d.seq]).toEqual([1, 2, 3, 4]);
    expect(await sync()).toMatchObject({ synced: 2, rejected: 0, movementsSynced: 2 });
    expect(server.received).toEqual([a.id, b.id, c.id, d.id]);
    expect(server.quantity('eau')).toBe(1);
  });

  it('stops at a network failure so that nothing overtakes, then continues with the same ids', async () => {
    const { db, server, sync } = await setup([row('eau', 2)]);
    const entry = await move(db, 'eau', 'entry', 5);
    const sale = await sell(db, [['eau', 6]]);
    server.failures.push(new TypeError('Failed to fetch'));
    expect(await sync()).toMatchObject({ synced: 0, movementsSynced: 0, retrying: 1 });
    expect(server.received).toEqual([entry.id]);
    expect(await stockStore.getLocalMovement(db, entry.id)).toMatchObject({ status: 'pending', attempts: 1, lastErrorCode: 'network' });
    // An automatic run respects the delay, for the sale behind it too.
    expect(await sync(false)).toMatchObject({ synced: 0, movementsSynced: 0 });
    expect(server.received).toHaveLength(1);
    expect(await sync()).toMatchObject({ synced: 1, movementsSynced: 1 });
    expect(server.received).toEqual([entry.id, entry.id, sale.id]);
    expect(server.quantity('eau')).toBe(1);
  });

  it('applies a movement once when the answer was lost or the app restarted', async () => {
    const { db, server, sync } = await setup([row('eau', 2)]);
    const entry = await move(db, 'eau', 'entry', 5);
    server.loseNextAnswer();
    expect((await sync()).networkError?.code).toBe('timeout');
    expect(server.quantity('eau')).toBe(7);
    await stockStore.markMovementSyncing(db, entry.id, clock); // killed while sending again
    expect(await store.resetInterrupted(db)).toBe(1);
    expect((await sync()).movementsSynced).toBe(1);
    expect(server.quantity('eau')).toBe(7);
    expect(server.journal).toHaveLength(1);
  });

  it('never overwrites a newer server stock with a correction', async () => {
    const { db, server, download, sync } = await setup([row('eau', 10)]);
    const correction = await move(db, 'eau', 'correction', 8);
    expect(correction.expectedMilli).toBe(10_000);
    server.change('eau', 20); // delivery recorded on another device
    expect(await sync()).toMatchObject({ movementsSynced: 0, movementsRejected: 1 });
    expect(server.quantity('eau')).toBe(30);
    const refused = (await stockStore.getLocalMovement(db, correction.id))!;
    expect(refused).toMatchObject({ status: 'rejected', lastErrorCode: 'stock_conflict' });
    expect(refused.lastErrorMessage).toContain('recomptez');
    await download();
    expect(await quantity(db, 'eau')).toBe(30);

    // Set aside by the owner: no longer listed or sent, still in the local database.
    await stockStore.dismissMovement(db, correction.id);
    expect(await stockStore.listLocalMovements(db, OWNER, clock)).toEqual([]);
    await sync();
    expect(server.received).toHaveLength(1);
    expect((await stockStore.getLocalMovement(db, correction.id))?.status).toBe('dismissed');
  });

  it('accepts a correction made after waiting operations of the same device', async () => {
    const { db, server, sync } = await setup([row('eau', 10)]);
    await sell(db, [['eau', 3]]);
    await move(db, 'eau', 'entry', 1);
    const correction = await move(db, 'eau', 'correction', 6);
    expect(correction.expectedMilli).toBe(8_000);
    await sell(db, [['eau', 1]]);
    expect(await sync()).toMatchObject({ synced: 2, movementsSynced: 2, movementsRejected: 0 });
    expect(server.quantity('eau')).toBe(5);
  });

  it('keeps the queue when the session expired', async () => {
    const { db, server, sync } = await setup([row('eau', 10)]);
    const entry = await move(db, 'eau', 'entry', 1);
    server.failures.push({ code: 'PGRST303', message: 'JWT expired' });
    expect((await sync()).authError).not.toBeNull();
    expect((await stockStore.getLocalMovement(db, entry.id))?.status).toBe('pending');
  });
});

describe('recording a movement', () => {
  it('refuses what the known stock does not allow', async () => {
    const { db } = await setup([row('eau', 2), row('cafe', 5, { tracking: false })]);
    await expect(move(db, 'eau', 'exit', 3)).rejects.toThrow('Stock insuffisant');
    await expect(move(db, 'cafe', 'entry', 3)).rejects.toThrow('pas suivi');
    await expect(move(db, 'eau', 'entry', 0)).rejects.toThrow('Quantité invalide');
    await expect(move(db, 'eau', 'correction', 1, 9)).rejects.toThrow('a changé pendant la saisie');
    expect(await stockStore.movementsToSync(db, OWNER)).toEqual([]);
  });
});

describe('purchases (Phase 15.1)', () => {
  const bought = (over: Partial<Purchase> = {}): Purchase => ({ cost: { unitMillimes: 800 }, date: '2026-12-14', reference: 'BL-17', supplier: 'Grossiste', ...over });

  it('keeps the purchase on the device and sends the same one at every attempt, before the sale that needs it', async () => {
    const { db, server, sync } = await setup([row('eau', 0)]);
    const entry = await move(db, 'eau', 'entry', 5, undefined, bought());
    const sale = await sell(db, [['eau', 5]]);
    expect((await stockStore.getLocalMovement(db, entry.id))!.purchase).toEqual(bought());
    server.loseNextAnswer();
    expect((await sync()).networkError?.code).toBe('timeout');
    expect(await sync()).toMatchObject({ synced: 1, movementsSynced: 1 });
    expect(server.received).toEqual([entry.id, entry.id, sale.id]);
    expect(server.payloads[0]).toMatchObject({ unit_cost_millimes: 800, purchase_date: '2026-12-14', reference: 'BL-17', supplier: 'Grossiste' });
    expect(server.payloads[1]).toEqual(server.payloads[0]);
    expect(server.payloads[0]).not.toHaveProperty('total_cost_millimes');
    expect(server.journal).toHaveLength(2);
  });

  it('never turns an unknown cost into zero, and keeps a typed zero', async () => {
    const { db } = await setup([row('eau', 0)]);
    const plain = stockStore.movementPayload(await move(db, 'eau', 'entry', 1));
    for (const key of ['unit_cost_millimes', 'total_cost_millimes', 'purchase_date', 'reference']) expect(plain).not.toHaveProperty(key);
    const undated = await move(db, 'eau', 'entry', 1, undefined, bought({ cost: null }));
    expect(stockStore.movementPayload(undated)).not.toHaveProperty('unit_cost_millimes');
    const free = await move(db, 'eau', 'entry', 1, undefined, bought({ cost: { totalMillimes: 0 }, date: null, reference: null }));
    expect(stockStore.movementPayload(free)).toMatchObject({ total_cost_millimes: 0 });
  });

  it('sends a loss as a loss, takes it from the known stock, and refuses more than the stock', async () => {
    const { db, server, sync } = await setup([row('eau', 5)]);
    await expect(move(db, 'eau', 'loss', 6)).rejects.toThrow('Stock insuffisant');
    const loss = await move(db, 'eau', 'loss', 2);
    expect(await quantity(db, 'eau')).toBe(3);
    expect((await stockStore.getLocalMovement(db, loss.id))!.type).toBe('loss');
    server.loseNextAnswer();
    await sync();
    await sync();
    expect(server.payloads.map((p) => p.type)).toEqual(['loss', 'loss']);
    expect(server.journal).toHaveLength(1);
  });

  it('refuses an invalid purchase and saves nothing', async () => {
    const { db } = await setup([row('eau', 5)]);
    for (const cost of [{ unitMillimes: -1 }, { unitMillimes: 1.5 }, { unitMillimes: 10_000_001 }, { totalMillimes: 10_000_001 }]) {
      await expect(move(db, 'eau', 'entry', 1, undefined, bought({ cost }))).rejects.toThrow('Prix d’achat invalide');
    }
    await expect(move(db, 'eau', 'entry', 1, undefined, bought({ date: '2026-12-16' }))).rejects.toThrow('futur');
    await expect(move(db, 'eau', 'entry', 1, undefined, bought({ date: '14/12/2026' }))).rejects.toThrow('Date d’achat invalide');
    await expect(move(db, 'eau', 'entry', 1, undefined, bought({ reference: 'x'.repeat(101) }))).rejects.toThrow('référence');
    await expect(move(db, 'eau', 'exit', 1, undefined, bought())).rejects.toThrow('Seule une entrée');
    expect(await stockStore.movementsToSync(db, OWNER)).toEqual([]);
  });
});

describe('local database upgrade', () => {
  const wrap = (native: DatabaseSync) =>
    createSqlDb({
      exec: async (sql) => native.exec(sql),
      run: async (sql, params: readonly SqlValue[] = []) => ({ changes: Number(native.prepare(sql).run(...params).changes) }),
      all: async <T>(sql: string, params: readonly SqlValue[] = []) => native.prepare(sql).all(...params) as T[],
    });

  it('adds the stock tables to a Phase 10 database and keeps its waiting sales', async () => {
    const native = new DatabaseSync(':memory:');
    native.exec(MIGRATIONS[0]);
    native.exec('PRAGMA user_version = 1');
    native.exec(`INSERT INTO local_sales (id, owner_id, device_id, seq, sold_at, business_date, total_millimes, item_count, status, created_at)
      VALUES ('old', '${OWNER}', 'dev-1', 41, '2026-12-14T10:00:00Z', '2026-12-14', 1000, 1, 'pending', '2026-12-14T10:00:00Z')`);
    const db = wrap(native);
    await migrate(db);
    expect((await store.salesToSync(db, OWNER)).map((s) => s.id)).toEqual(['old']);
    expect(await stockStore.loadStock(db, OWNER)).toBeNull();
    await save(db as TestDb, [row('eau', 3)]);
    expect((await move(db as TestDb, 'eau', 'entry', 1)).seq).toBe(42); // after the waiting sale
  });

  it('drops a stock copy ordered by the clock, and keeps the waiting movements', async () => {
    const native = new DatabaseSync(':memory:');
    native.exec(MIGRATIONS[0] + MIGRATIONS[1]);
    native.exec('PRAGMA user_version = 2');
    native.exec(`INSERT INTO stock_cache_info (owner_id, requested_at) VALUES ('${OWNER}', '2030-01-01T00:00:00Z');
      INSERT INTO local_stock_movements (id, owner_id, device_id, seq, product_id, product_name, type, unit, quantity_milli, occurred_at, status)
      VALUES ('waiting', '${OWNER}', 'dev-1', 7, 'eau', 'Eau', 'entry', 'bottle', 2000, '2026-12-14T10:00:00Z', 'pending')`);
    const db = wrap(native);
    await migrate(db);
    expect(await stockStore.loadStock(db, OWNER)).toBeNull();
    await save(db as TestDb, [row('eau', 3)]);
    expect(await quantity(db as TestDb, 'eau')).toBe(5);
    expect((await stockStore.movementsToSync(db, OWNER)).map((m) => m.id)).toEqual(['waiting']);
  });

  it('adds the purchase columns and keeps the waiting operations, sent as before', async () => {
    const native = new DatabaseSync(':memory:');
    native.exec(MIGRATIONS[0] + MIGRATIONS[1] + MIGRATIONS[2]);
    native.exec('PRAGMA user_version = 3');
    native.exec(`INSERT INTO local_stock_movements (id, owner_id, device_id, seq, product_id, product_name, type, unit, quantity_milli, occurred_at, status)
      VALUES ('waiting', '${OWNER}', 'dev-1', 7, 'eau', 'Eau', 'entry', 'bottle', 2000, '2026-12-14T10:00:00Z', 'pending')`);
    const db = wrap(native);
    expect(await migrate(db)).toBe(SCHEMA_VERSION);
    const [waiting] = await stockStore.movementsToSync(db, OWNER);
    expect(waiting).toMatchObject({ id: 'waiting', quantityMilli: 2000, purchase: null });
    expect(stockStore.movementPayload(waiting)).not.toHaveProperty('unit_cost_millimes');
    expect(await migrate(db)).toBe(SCHEMA_VERSION); // nothing more at the next start
  });
});
