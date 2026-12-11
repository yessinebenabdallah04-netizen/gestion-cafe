/**
 * @jest-environment node
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { SalePayload } from '@/lib/sales/cart';
import type { Category, Product } from '@/types/models';

import { migrate, SCHEMA_VERSION } from './schema';
import * as store from './store';
import { openTestDb } from './testDb';

const OWNER = 'owner-1';
const OTHER = 'owner-2';
const NOW = new Date('2026-12-11T10:00:00Z');

let n = 0;
const uid = () => `id-${++n}`;

function payload(lines: [string, string, number, number][], soldAt = '2026-12-11T09:59:00Z', id = uid()): SalePayload {
  return {
    id,
    sold_at: soldAt,
    items: lines.map(([productId, name, price, quantity]) => ({
      id: uid(),
      product_id: productId,
      product_name: name,
      unit_price_millimes: price,
      quantity,
    })),
  };
}

const cat = (id: string, name: string, sort: number): Category => ({
  id,
  owner_id: OWNER,
  name,
  sort_order: sort,
  created_at: '',
  updated_at: '',
});
const prod = (id: string, categoryId: string, name: string, price: number, active = true): Product => ({
  id,
  owner_id: OWNER,
  category_id: categoryId,
  name,
  price_millimes: price,
  image_url: null,
  is_active: active,
  created_at: '',
  updated_at: '',
});

describe('local schema', () => {
  it('creates the versioned schema and migrating again changes nothing', async () => {
    const db = await openTestDb();
    expect((await db.first<{ user_version: number }>('PRAGMA user_version'))?.user_version).toBe(SCHEMA_VERSION);
    await expect(migrate(db)).resolves.toBe(SCHEMA_VERSION);
    const tables = (await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")).map(
      (t) => t.name,
    );
    expect(tables).toEqual(
      expect.arrayContaining(['meta', 'cached_categories', 'cached_products', 'catalog_cache_info', 'local_sales', 'local_sale_items']),
    );
    // No column for passwords, tokens or e-mail addresses.
    const columns = (
      await db.all<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'table'")
    ).map((t) => t.sql.toLowerCase());
    for (const word of ['password', 'token', 'email', 'secret']) expect(columns.join(' ')).not.toContain(word);
  });
});

describe('catalog cache', () => {
  it('saves and reloads the owner’s catalog with ids, categories, prices and the update time', async () => {
    const db = await openTestDb();
    expect(await store.loadCatalog(db, OWNER)).toBeNull();
    await store.saveCatalog(
      db,
      OWNER,
      { categories: [cat('c2', 'Jus', 2), cat('c1', 'Café', 1)], products: [prod('p1', 'c1', 'Express', 1500), prod('p2', 'c2', 'Citronnade', 2250, false)] },
      NOW,
    );
    const cached = await store.loadCatalog(db, OWNER);
    expect(cached?.updatedAt).toBe(NOW.toISOString());
    expect(cached?.categories.map((c) => c.name)).toEqual(['Café', 'Jus']);
    expect(cached?.products.map((p) => [p.id, p.category_id, p.name, p.price_millimes, p.is_active])).toEqual([
      ['p2', 'c2', 'Citronnade', 2250, false],
      ['p1', 'c1', 'Express', 1500, true],
    ]);
    // Another owner on the same device sees no cache.
    expect(await store.loadCatalog(db, OTHER)).toBeNull();
  });

  it('replaces the cache atomically and keeps the previous one when the new copy is invalid', async () => {
    const db = await openTestDb();
    await store.saveCatalog(db, OWNER, { categories: [cat('c1', 'Café', 1)], products: [prod('p1', 'c1', 'Express', 1500)] }, NOW);
    await expect(
      store.saveCatalog(db, OWNER, { categories: [cat('c1', 'Café', 1)], products: [prod('p9', 'c1', 'Faux', 1.5)] }, NOW),
    ).rejects.toThrow('Prix invalide');
    await expect(
      store.saveCatalog(db, OWNER, { categories: [], products: [prod('p9', 'cX', 'Orphelin', 1000)] }, NOW),
    ).rejects.toThrow('Produit invalide');
    // A failure in the middle of the write rolls everything back.
    db.failNext(/INSERT INTO cached_products/);
    await expect(
      store.saveCatalog(db, OWNER, { categories: [cat('c1', 'Café', 1)], products: [prod('p2', 'c1', 'Nouveau', 2000)] }, new Date('2026-12-12T00:00:00Z')),
    ).rejects.toThrow('Échec simulé');
    const cached = await store.loadCatalog(db, OWNER);
    expect(cached?.products.map((p) => p.name)).toEqual(['Express']);
    expect(cached?.updatedAt).toBe(NOW.toISOString());
  });
});

describe('local sales', () => {
  it('saves a sale with its product snapshots and integer millime totals', async () => {
    const db = await openTestDb();
    const sale = await store.enqueueSale(db, {
      ownerId: OWNER,
      deviceId: 'dev-1',
      payload: payload([
        ['p1', ' Express ', 1500, 3],
        ['p2', 'Citronnade', 2250, 2],
      ]),
      now: NOW,
    });
    expect(sale.status).toBe('pending');
    expect(sale.totalMillimes).toBe(9000);
    expect(sale.itemCount).toBe(5);
    expect(sale.businessDate).toBe('2026-12-11');
    expect(sale.items.map((i) => [i.productName, i.unitPriceMillimes, i.quantity, i.subtotalMillimes])).toEqual([
      ['Express', 1500, 3, 4500],
      ['Citronnade', 2250, 2, 4500],
    ]);
    // What is sent later is exactly what was saved, with the same ids.
    const sent = store.payloadOf(sale);
    expect(sent.id).toBe(sale.id);
    expect(sent.items.map((i) => i.id)).toEqual(sale.items.map((i) => i.id));
    expect(sent.device_id).toBe('dev-1');
  });

  it('uses the Tunis business date (00:30 in Tunis is 23:30 UTC the day before)', async () => {
    const db = await openTestDb();
    const sale = await store.enqueueSale(db, {
      ownerId: OWNER,
      deviceId: 'd',
      payload: payload([['p1', 'Express', 1500, 1]], '2026-12-10T23:30:00Z'),
      now: NOW,
    });
    expect(sale.businessDate).toBe('2026-12-11');
  });

  it('refuses invalid sales before writing anything (same limits as Phase 6)', async () => {
    const db = await openTestDb();
    const bad: [string, SalePayload][] = [
      ['empty', payload([])],
      ['quantity 0', payload([['p1', 'Express', 1500, 0]])],
      ['quantity 1000', payload([['p1', 'Express', 1500, 1000]])],
      ['decimal price', payload([['p1', 'Express', 1500.5, 1]])],
      ['price too high', payload([['p1', 'Express', 10_000_001, 1]])],
      ['duplicate product', payload([['p1', 'Express', 1500, 1], ['p1', 'Express', 1500, 1]])],
      ['empty name', payload([['p1', '  ', 1500, 1]])],
      ['51 lines', payload(Array.from({ length: 51 }, (_, i) => [`p${i}`, `P${i}`, 1000, 1] as [string, string, number, number]))],
      ['bad date', payload([['p1', 'Express', 1500, 1]], 'hier')],
    ];
    for (const [, p] of bad) {
      await expect(store.enqueueSale(db, { ownerId: OWNER, deviceId: 'd', payload: p, now: NOW })).rejects.toThrow(
        store.LocalSaleError,
      );
    }
    expect((await db.first<{ n: number }>('SELECT COUNT(*) AS n FROM local_sales'))?.n).toBe(0);
    expect((await db.first<{ n: number }>('SELECT COUNT(*) AS n FROM local_sale_items'))?.n).toBe(0);
  });

  it('writes a sale and all its lines, or nothing (transaction rollback)', async () => {
    const db = await openTestDb();
    db.failNext(/INSERT INTO local_sale_items/);
    await expect(
      store.enqueueSale(db, { ownerId: OWNER, deviceId: 'd', payload: payload([['p1', 'Express', 1500, 1], ['p2', 'Thé', 1000, 1]]), now: NOW }),
    ).rejects.toThrow('Échec simulé');
    expect((await db.first<{ n: number }>('SELECT COUNT(*) AS n FROM local_sales'))?.n).toBe(0);
    expect((await db.first<{ n: number }>('SELECT COUNT(*) AS n FROM local_sale_items'))?.n).toBe(0);
    // The database is still usable afterwards.
    await expect(
      store.enqueueSale(db, { ownerId: OWNER, deviceId: 'd', payload: payload([['p1', 'Express', 1500, 1]]), now: NOW }),
    ).resolves.toMatchObject({ status: 'pending' });
  });

  it('never saves the same sale id twice', async () => {
    const db = await openTestDb();
    const p = payload([['p1', 'Express', 1500, 1]]);
    await store.enqueueSale(db, { ownerId: OWNER, deviceId: 'd', payload: p, now: NOW });
    await expect(store.enqueueSale(db, { ownerId: OWNER, deviceId: 'd', payload: p, now: NOW })).rejects.toThrow(
      'déjà enregistrée',
    );
    expect((await db.first<{ n: number }>('SELECT COUNT(*) AS n FROM local_sales'))?.n).toBe(1);
  });

  it('keeps pending sales after the app is closed and reopened', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cafemanager-'));
    const file = path.join(dir, 'local.db');
    const first = await openTestDb(file);
    const sale = await store.enqueueSale(first, {
      ownerId: OWNER,
      deviceId: 'dev-1',
      payload: payload([['p1', 'Express', 1500, 2]]),
      now: NOW,
    });
    await first.close();

    const reopened = await openTestDb(file);
    const queue = await store.salesToSync(reopened, OWNER);
    expect(queue.map((s) => [s.id, s.status, s.totalMillimes, s.items[0].productName, s.items[0].unitPriceMillimes])).toEqual([
      [sale.id, 'pending', 3000, 'Express', 1500],
    ]);
    await reopened.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('keeps each owner’s queue separate and in creation order', async () => {
    const db = await openTestDb();
    const a = await store.enqueueSale(db, { ownerId: OWNER, deviceId: 'd', payload: payload([['p1', 'A', 1000, 1]]), now: NOW });
    const b = await store.enqueueSale(db, { ownerId: OTHER, deviceId: 'd', payload: payload([['p1', 'B', 1000, 1]]), now: NOW });
    const c = await store.enqueueSale(db, { ownerId: OWNER, deviceId: 'd', payload: payload([['p1', 'C', 1000, 1]]), now: NOW });
    expect((await store.salesToSync(db, OWNER)).map((s) => s.id)).toEqual([a.id, c.id]);
    expect((await store.salesToSync(db, OTHER)).map((s) => s.id)).toEqual([b.id]);
    expect(await store.queueCounts(db, OWNER)).toEqual({ pending: 2, syncing: 0, rejected: 0, synced: 0 });
  });

  it('puts sales interrupted while syncing back in the queue, and never prunes unsynced sales', async () => {
    const db = await openTestDb();
    const a = await store.enqueueSale(db, { ownerId: OWNER, deviceId: 'd', payload: payload([['p1', 'A', 1000, 1]]), now: NOW });
    const b = await store.enqueueSale(db, { ownerId: OWNER, deviceId: 'd', payload: payload([['p1', 'B', 1000, 1]]), now: NOW });
    await store.markSyncing(db, a.id, NOW);
    await store.markRejected(db, b.id, { code: 'P0001', message: 'clôturée' });
    expect(await store.resetInterrupted(db)).toBe(1);
    expect((await store.getLocalSale(db, a.id))?.status).toBe('pending');
    expect(await store.pruneSynced(db, new Date('2030-01-01'))).toBe(0);
    expect(await store.queueCounts(db, OWNER)).toEqual({ pending: 1, syncing: 0, rejected: 1, synced: 0 });
  });

  it('creates one device id and keeps it', async () => {
    const db = await openTestDb();
    const first = await store.getDeviceId(db, () => 'dev-A');
    const second = await store.getDeviceId(db, () => 'dev-B');
    expect([first, second]).toEqual(['dev-A', 'dev-A']);
  });
});
