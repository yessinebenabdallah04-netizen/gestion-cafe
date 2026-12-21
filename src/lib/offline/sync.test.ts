/**
 * @jest-environment node
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { toBusinessDate } from '@/lib/dates';

import { classifyFailure, retryDelayMs, SyncTimeoutError } from './classify';
import * as store from './store';
import { createSyncEngine, type ServerSale } from './sync';
import { openTestDb, type TestDb } from './testDb';

const OWNER = 'owner-1';
const OTHER = 'owner-2';
let clock = new Date('2026-12-11T10:00:00Z');
const now = () => clock;
let n = 0;
const uid = () => `id-${++n}`;

type Payload = ReturnType<typeof store.payloadOf>;

/** Behaves like record_sale: idempotent on the id, closed days, known products, future dates, owners. */
function fakeServer() {
  const sales = new Map<string, ServerSale & { owner: string; payload: Payload }>();
  const closedDays = new Set<string>();
  const products = new Set(['p1', 'p2']);
  let owner = OWNER;
  let number = 0;
  let serverClock = () => clock;
  const failures: unknown[] = [];
  let calls = 0;
  /** When set, the server records the sale but the answer never arrives. */
  let loseAnswer = false;

  async function recordSale(payload: Payload): Promise<ServerSale> {
    calls++;
    const failure = failures.shift();
    if (failure) throw failure;
    const existing = sales.get(payload.id);
    if (existing) {
      if (existing.owner !== owner) throw { code: '23505', message: 'Identifiant de vente déjà utilisé' };
      return existing;
    }
    const soldAt = new Date(payload.sold_at);
    if (soldAt.getTime() > serverClock().getTime() + 10 * 60_000) {
      throw { code: '22023', message: "Date de vente dans le futur : vérifiez l'heure de l'appareil" };
    }
    const date = toBusinessDate(soldAt);
    if (closedDays.has(date)) throw { code: 'P0001', message: `La journée du ${date} est déjà clôturée` };
    for (const i of payload.items) if (!products.has(i.product_id)) throw { code: '23503', message: 'Produit inconnu' };
    const total = payload.items.reduce((t, i) => t + i.quantity * i.unit_price_millimes, 0);
    const sale = {
      id: payload.id,
      sale_number: ++number,
      business_date: date,
      total_millimes: total,
      created_at: serverClock().toISOString(),
      owner,
      payload,
    };
    sales.set(payload.id, sale);
    if (loseAnswer) {
      loseAnswer = false;
      return new Promise<ServerSale>(() => undefined); // never answers: the engine times out
    }
    return sale;
  }

  return {
    recordSale,
    recordMovement: async (m: { id: string }) => ({ id: m.id }), // stock: see stockSync.test.ts
    sales,
    closedDays,
    products,
    failures,
    calls: () => calls,
    setOwner: (o: string) => (owner = o),
    loseNextAnswer: () => (loseAnswer = true),
    setServerClock: (f: () => Date) => (serverClock = f),
  };
}

async function sell(db: TestDb, lines: [string, number, number][], soldAt = clock, owner = OWNER) {
  return store.enqueueSale(db, {
    ownerId: owner,
    deviceId: 'dev-1',
    payload: {
      id: uid(),
      sold_at: soldAt.toISOString(),
      items: lines.map(([productId, price, quantity]) => ({
        id: uid(),
        product_id: productId,
        product_name: productId === 'p1' ? 'Express' : 'Citronnade',
        unit_price_millimes: price,
        quantity,
      })),
    },
    now: clock,
  });
}

beforeEach(() => {
  clock = new Date('2026-12-11T10:00:00Z');
});

describe('synchronisation', () => {
  it('sends pending sales in order and marks them synced only after the server answered', async () => {
    const db = await openTestDb();
    const server = fakeServer();
    const engine = createSyncEngine({ db, recordSale: server.recordSale, recordMovement: server.recordMovement, now });
    const a = await sell(db, [['p1', 1500, 2]]);
    const b = await sell(db, [['p2', 2250, 1], ['p1', 1500, 1]]);
    const c = await sell(db, [['p2', 2250, 4]]);

    const result = await engine.sync(OWNER);
    expect(result).toMatchObject({ synced: 3, rejected: 0, retrying: 0, authError: null, networkError: null, mismatches: [] });
    expect([...server.sales.values()].map((s) => [s.id, s.sale_number])).toEqual([
      [a.id, 1],
      [b.id, 2],
      [c.id, 3],
    ]);
    const local = await store.getLocalSale(db, b.id);
    expect(local).toMatchObject({ status: 'synced', serverSaleNumber: 2, serverTotalMillimes: 3750, totalMillimes: 3750 });
    // Server totals equal the local millime totals.
    for (const s of [a, b, c]) expect(server.sales.get(s.id)?.total_millimes).toBe(s.totalMillimes);
  });

  it('is idempotent: syncing again, or the same sale twice, never creates a duplicate', async () => {
    const db = await openTestDb();
    const server = fakeServer();
    const engine = createSyncEngine({ db, recordSale: server.recordSale, recordMovement: server.recordMovement, now });
    const a = await sell(db, [['p1', 1500, 1]]);
    await engine.sync(OWNER);
    await engine.sync(OWNER);
    await engine.sync(OWNER, { manual: true });
    expect(server.sales.size).toBe(1);
    // Even if the local state were lost and the same sale sent again, the server keeps one.
    await server.recordSale(store.payloadOf(a));
    expect(server.sales.size).toBe(1);
    // Two runs started together share one run.
    await sell(db, [['p2', 2250, 1]]);
    const [r1, r2] = await Promise.all([engine.sync(OWNER), engine.sync(OWNER)]);
    expect(r1).toBe(r2);
    expect(server.sales.size).toBe(2);
  });

  it('stops on a network failure, keeps the order, and retries later with the same id', async () => {
    const db = await openTestDb();
    const server = fakeServer();
    const engine = createSyncEngine({ db, recordSale: server.recordSale, recordMovement: server.recordMovement, now });
    const a = await sell(db, [['p1', 1500, 1]]);
    const b = await sell(db, [['p2', 2250, 1]]);
    server.failures.push(new TypeError('Failed to fetch'));

    const first = await engine.sync(OWNER);
    expect(first).toMatchObject({ synced: 0, retrying: 1 });
    expect(first.networkError?.code).toBe('network');
    expect(server.calls()).toBe(1); // b was not sent before a
    const waiting = await store.getLocalSale(db, a.id);
    expect(waiting).toMatchObject({ status: 'pending', attempts: 1, lastErrorCode: 'network' });
    expect(Date.parse(waiting?.nextAttemptAt ?? '') - clock.getTime()).toBe(retryDelayMs(1));

    // Not due yet: an automatic run sends nothing (no rapid retries).
    clock = new Date(clock.getTime() + 5_000);
    expect(await engine.sync(OWNER)).toMatchObject({ synced: 0, retrying: 0 });
    expect(server.calls()).toBe(1);

    // Due: both go, a first, with a's original id.
    clock = new Date(clock.getTime() + 10_000);
    expect(await engine.sync(OWNER)).toMatchObject({ synced: 2 });
    expect([...server.sales.keys()]).toEqual([a.id, b.id]);
  });

  it('retries after a timeout without duplicating the sale the server had already recorded', async () => {
    const db = await openTestDb();
    const server = fakeServer();
    const engine = createSyncEngine({ db, recordSale: server.recordSale, recordMovement: server.recordMovement, now, timeoutMs: 50 });
    const a = await sell(db, [['p1', 1500, 3]]);
    server.loseNextAnswer();

    const first = await engine.sync(OWNER);
    expect(first.networkError?.code).toBe('timeout');
    expect((await store.getLocalSale(db, a.id))?.status).toBe('pending');
    expect(server.sales.size).toBe(1); // recorded on the server, answer lost

    const second = await engine.sync(OWNER, { manual: true });
    expect(second.synced).toBe(1);
    expect(server.sales.size).toBe(1);
    expect((await store.getLocalSale(db, a.id))?.serverSaleNumber).toBe(1);
  });

  it('survives an app restart in the middle of a synchronisation', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cafemanager-sync-'));
    const file = path.join(dir, 'local.db');
    const server = fakeServer();
    const db1 = await openTestDb(file);
    const a = await sell(db1, [['p1', 1500, 1]]);
    // The app is killed after the sale was sent and recorded, before the answer was saved.
    await store.markSyncing(db1, a.id, clock);
    await server.recordSale(store.payloadOf((await store.getLocalSale(db1, a.id))!));
    await db1.close();

    const db2 = await openTestDb(file);
    expect(await store.resetInterrupted(db2)).toBe(1);
    const engine = createSyncEngine({ db: db2, recordSale: server.recordSale, recordMovement: server.recordMovement, now });
    expect((await engine.sync(OWNER)).synced).toBe(1);
    expect(server.sales.size).toBe(1);
    expect((await store.getLocalSale(db2, a.id))?.status).toBe('synced');
    await db2.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('keeps a sale of a closed day as rejected, unchanged, and goes on with the others', async () => {
    const db = await openTestDb();
    const server = fakeServer();
    const engine = createSyncEngine({ db, recordSale: server.recordSale, recordMovement: server.recordMovement, now });
    const yesterday = await sell(db, [['p1', 1500, 2]], new Date('2026-12-10T12:00:00Z'));
    const today = await sell(db, [['p2', 2250, 1]]);
    server.closedDays.add('2026-12-10');

    const result = await engine.sync(OWNER);
    expect(result).toMatchObject({ synced: 1, rejected: 1 });
    const rejected = await store.getLocalSale(db, yesterday.id);
    expect(rejected).toMatchObject({
      status: 'rejected',
      lastErrorCode: 'P0001',
      // Nothing changed to force it through: same date, amount, lines.
      soldAt: yesterday.soldAt,
      businessDate: '2026-12-10',
      totalMillimes: 3000,
      items: yesterday.items,
    });
    expect(rejected?.lastErrorMessage).toContain('10/12/2026 est déjà clôturée');
    expect(server.sales.has(yesterday.id)).toBe(false);
    expect(server.sales.has(today.id)).toBe(true);

    // Never sent again automatically, not even by "Synchroniser maintenant".
    const calls = server.calls();
    await engine.sync(OWNER, { manual: true });
    expect(server.calls()).toBe(calls);
    expect(await store.queueCounts(db, OWNER)).toEqual({ pending: 0, syncing: 0, rejected: 1, synced: 1 });
  });

  it('rejects a sale with an unknown product or invalid data, keeping it on the device', async () => {
    const db = await openTestDb();
    const server = fakeServer();
    const engine = createSyncEngine({ db, recordSale: server.recordSale, recordMovement: server.recordMovement, now });
    const a = await sell(db, [['p1', 1500, 1]]);
    server.products.delete('p1');
    const b = await sell(db, [['p2', 2250, 1]]);
    server.failures.push(undefined, { code: '22023', message: 'Prix invalide' });
    // (first failure slot empty: a reaches the product check; b gets the validation error)
    const result = await engine.sync(OWNER);
    expect(result.rejected).toBe(2);
    expect((await store.getLocalSale(db, a.id))?.lastErrorMessage).toContain('n’existe plus');
    expect((await store.getLocalSale(db, b.id))?.lastErrorMessage).toContain('Prix invalide');
  });

  it('pauses on an expired session without losing or rejecting the sale', async () => {
    const db = await openTestDb();
    const server = fakeServer();
    const engine = createSyncEngine({ db, recordSale: server.recordSale, recordMovement: server.recordMovement, now });
    const a = await sell(db, [['p1', 1500, 1]]);
    await sell(db, [['p2', 2250, 1]]);
    server.failures.push({ code: 'PGRST303', message: 'JWT expired' });
    const result = await engine.sync(OWNER);
    expect(result.authError?.message).toBe('Session expirée : reconnectez-vous pour synchroniser.');
    expect(server.calls()).toBe(1);
    expect(await store.getLocalSale(db, a.id)).toMatchObject({ status: 'pending', nextAttemptAt: null });
    // After signing in again, everything goes.
    expect((await engine.sync(OWNER)).synced).toBe(2);
  });

  it('only sends the signed-in owner’s sales (owner isolation)', async () => {
    const db = await openTestDb();
    const server = fakeServer();
    const engine = createSyncEngine({ db, recordSale: server.recordSale, recordMovement: server.recordMovement, now });
    await sell(db, [['p1', 1500, 1]], clock, OWNER);
    const other = await sell(db, [['p1', 1500, 1]], clock, OTHER);
    await engine.sync(OWNER);
    expect(server.sales.has(other.id)).toBe(false);
    expect((await store.getLocalSale(db, other.id))?.status).toBe('pending');
    // A sale id already used by another account is refused, not overwritten.
    server.setOwner(OTHER);
    await engine.sync(OTHER);
    server.setOwner(OWNER);
    const mine = await sell(db, [['p2', 2250, 1]]);
    server.sales.set(mine.id, { ...server.sales.get(other.id)!, id: mine.id, owner: OTHER });
    expect((await engine.sync(OWNER)).rejected).toBe(1);
    expect((await store.getLocalSale(db, mine.id))?.lastErrorCode).toBe('23505');
  });

  it('lets the server decide on the date: a device clock in the future is refused, and the offset is measured', async () => {
    const db = await openTestDb();
    const server = fakeServer();
    const engine = createSyncEngine({ db, recordSale: server.recordSale, recordMovement: server.recordMovement, now });
    // Device 2 hours ahead of the server.
    server.setServerClock(() => new Date(clock.getTime() - 2 * 3600_000));
    const ahead = await sell(db, [['p1', 1500, 1]]);
    expect((await engine.sync(OWNER)).rejected).toBe(1);
    expect((await store.getLocalSale(db, ahead.id))?.lastErrorMessage).toContain('futur');

    // Device 3 minutes behind: accepted, and the offset is reported (+180 s).
    server.setServerClock(() => new Date(clock.getTime() + 180_000));
    await sell(db, [['p2', 2250, 1]]);
    const result = await engine.sync(OWNER);
    expect(result.synced).toBe(1);
    expect(result.clockOffsetMs).toBe(180_000);
  });

  it('handles many sales in order', async () => {
    const db = await openTestDb();
    const server = fakeServer();
    const engine = createSyncEngine({ db, recordSale: server.recordSale, recordMovement: server.recordMovement, now });
    const made = [];
    for (let i = 0; i < 40; i++) made.push(await sell(db, [['p1', 1500, (i % 5) + 1]]));
    expect((await engine.sync(OWNER)).synced).toBe(40);
    expect([...server.sales.keys()]).toEqual(made.map((s) => s.id));
    const total = [...server.sales.values()].reduce((t, s) => t + s.total_millimes, 0);
    expect(total).toBe(made.reduce((t, s) => t + s.totalMillimes, 0));
  });
});

describe('failure classification', () => {
  it('retries network problems, timeouts and unknown server errors', () => {
    expect(classifyFailure(new TypeError('Failed to fetch')).kind).toBe('retry');
    expect(classifyFailure(new SyncTimeoutError()).kind).toBe('retry');
    expect(classifyFailure({ code: '57014', message: 'canceling statement' }).kind).toBe('retry');
    expect(classifyFailure({ message: 'Bad gateway' }).kind).toBe('retry');
  });

  it('waits for a new sign-in on session errors', () => {
    for (const code of ['28000', '42501', 'PGRST301', 'PGRST303']) expect(classifyFailure({ code }).kind).toBe('auth');
    expect(classifyFailure({ status: 401 }).kind).toBe('auth');
  });

  it('rejects what the server refused after checking it', () => {
    for (const code of ['P0001', '22023', '23503', '23505', '23514']) expect(classifyFailure({ code, message: 'x' }).kind).toBe('rejected');
    expect(classifyFailure({ code: '23514', message: 'new row violates check constraint "x"' }).message).not.toMatch(/violates|constraint/);
    expect(classifyFailure({ code: 'XX000', message: 'internal error at line 3' }).message).toBe('Erreur inattendue du serveur. Nouvel essai automatique.');
    expect(classifyFailure({ code: 'P0001', message: 'La journée du 2026-12-10 est déjà clôturée' }).message).toContain(
      'Une journée clôturée ne peut plus recevoir de vente',
    );
  });

  it('spaces retries out: 10 s, 30 s, 1 min … then every 30 min', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(retryDelayMs)).toEqual([
      10_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000, 1_800_000,
    ]);
  });
});
