import type { LocalSale } from '@/lib/offline/store';
import type { StockItem } from '@/lib/stock/stock';

import { createNotificationController, type KeyValue } from './controller';
import type { NotificationPlatform, PermissionState } from './platform';
import { UNAVAILABLE_PLATFORM } from './platform';
import { DEFAULT_PREFS, formatMinutes, parsePrefs, prefsKey, shiftMinutes, type NotificationPrefs } from './prefs';
import {
  isManagedId,
  planClosingReminders,
  planPendingReminder,
  reconcile,
  routeForData,
  shouldPresent,
  tunisInstant,
  type NotificationContent,
  type PlannedNotification,
} from './rules';

const OWNER = '11111111-1111-1111-1111-111111111111';
const ON: NotificationPrefs = { ...DEFAULT_PREFS, enabled: true };

let n = 0;
function sale(over: Partial<LocalSale>): LocalSale {
  n += 1;
  return {
    id: `aaaaaaaa-0000-0000-0000-${String(n).padStart(12, '0')}`,
    ownerId: OWNER,
    deviceId: 'device',
    seq: n,
    soldAt: '2026-12-12T09:00:00.000Z',
    businessDate: '2026-12-12',
    totalMillimes: 1500,
    itemCount: 1,
    status: 'pending',
    createdAt: '2026-12-12T09:00:00.000Z',
    attempts: 0,
    lastAttemptAt: null,
    nextAttemptAt: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    syncedAt: null,
    serverSaleNumber: null,
    serverBusinessDate: null,
    serverTotalMillimes: null,
    items: [],
    ...over,
  };
}

function fakePlatform(permission: PermissionState = { granted: true, canAskAgain: true }, answer?: PermissionState) {
  const shown: NotificationContent[] = [];
  const scheduled = new Map<string, PlannedNotification>();
  const calls = { request: 0, channels: 0, cancel: 0, schedule: 0 };
  const state = { permission };
  const platform: NotificationPlatform = {
    available: true,
    getPermission: async () => state.permission,
    requestPermission: async () => {
      calls.request += 1;
      state.permission = answer ?? { granted: true, canAskAgain: true };
      return state.permission;
    },
    ensureChannels: async () => {
      calls.channels += 1;
    },
    presentNow: async (c) => {
      shown.push(c);
    },
    schedule: async (p) => {
      calls.schedule += 1;
      scheduled.set(p.id, p);
    },
    cancel: async (id) => {
      calls.cancel += 1;
      scheduled.delete(id);
    },
    listScheduled: async () => [...scheduled.values()].map((p) => ({ id: p.id, at: p.at.getTime(), body: p.body })),
  };
  return { platform, shown, scheduled, calls, state };
}

function memoryKv(initial: Record<string, string> = {}): KeyValue & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => void data.set(k, v) };
}

const at = (iso: string) => () => new Date(iso);

describe('preferences', () => {
  it('defaults: everything prepared but the master switch off until the owner turns it on', () => {
    expect(parsePrefs(null)).toEqual({ enabled: false, sync: true, stock: true, pendingReminder: true, closingReminder: true, closingMinutes: 1320 });
  });
  it('restores stored values after a restart and ignores invalid ones', () => {
    const stored = JSON.stringify({ enabled: true, sync: false, stock: false, pendingReminder: false, closingReminder: true, closingMinutes: 1290 });
    expect(parsePrefs(stored)).toEqual({ enabled: true, sync: false, stock: false, pendingReminder: false, closingReminder: true, closingMinutes: 1290 });
    expect(parsePrefs('{"enabled":"yes","closingMinutes":5000}')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('not json')).toEqual(DEFAULT_PREFS);
    expect(prefsKey(OWNER)).toBe(`notif_prefs:${OWNER}`);
  });
  it('formats and moves the reminder time by 15 min, wrapping at midnight', () => {
    expect(formatMinutes(1320)).toBe('22:00');
    expect(formatMinutes(5)).toBe('00:05');
    expect(shiftMinutes(1320, 15)).toBe(1335);
    expect(shiftMinutes(1425, 15)).toBe(0);
    expect(shiftMinutes(0, -15)).toBe(1425);
  });
});

describe('permission', () => {
  it('granted: enabling asks the system once, after creating the Android channels', async () => {
    const f = fakePlatform({ granted: false, canAskAgain: true });
    const c = createNotificationController({ platform: f.platform, kv: memoryKv() });
    expect(await c.requestEnable()).toEqual({ ok: true });
    expect(f.calls.channels).toBe(1);
    expect(f.calls.request).toBe(1);
  });
  it('denied: stays off, and the system is never asked a second time', async () => {
    const f = fakePlatform({ granted: false, canAskAgain: true }, { granted: false, canAskAgain: true });
    const kv = memoryKv();
    const c = createNotificationController({ platform: f.platform, kv });
    expect(await c.requestEnable()).toEqual({ ok: false, reason: 'denied' });
    expect(await c.requestEnable()).toEqual({ ok: false, reason: 'blocked' });
    expect(f.calls.request).toBe(1);
  });
  it('blocked by the system (cannot ask again): no prompt, the owner is sent to the settings', async () => {
    const f = fakePlatform({ granted: false, canAskAgain: false });
    const c = createNotificationController({ platform: f.platform, kv: memoryKv() });
    expect(await c.requestEnable()).toEqual({ ok: false, reason: 'blocked' });
    expect(f.calls.request).toBe(0);
  });
  it('already allowed: no prompt', async () => {
    const f = fakePlatform();
    const c = createNotificationController({ platform: f.platform, kv: memoryKv() });
    expect(await c.requestEnable()).toEqual({ ok: true });
    expect(f.calls.request).toBe(0);
  });
  it('unavailable (web): reports it and does nothing else', async () => {
    const c = createNotificationController({ platform: UNAVAILABLE_PLATFORM, kv: memoryKv() });
    expect(await c.requestEnable()).toEqual({ ok: false, reason: 'unavailable' });
    await expect(c.refreshClosing({ prefs: ON, closedDates: new Set() })).resolves.toBeUndefined();
  });
});

describe('synchronisation notifications', () => {
  const now = at('2026-12-12T12:00:00.000Z');

  it('announces sales that waited (offline) once synchronised, with no amount in the text', async () => {
    const f = fakePlatform();
    const kv = memoryKv({ [`notif_sync_mark:${OWNER}`]: '2026-12-12T10:00:00.000Z' });
    const c = createNotificationController({ platform: f.platform, kv, now });
    const waited = [1, 2, 3].map(() => sale({ status: 'synced', createdAt: '2026-12-12T09:00:00.000Z', syncedAt: '2026-12-12T11:00:00.000Z' }));
    await c.onSales({ ownerId: OWNER, sales: waited, prefs: ON });
    expect(f.shown).toEqual([{ title: 'Synchronisation terminée', body: '3 ventes synchronisées.', data: { kind: 'sync' } }]);
    expect(f.shown[0].body).not.toMatch(/DT|1\.500/);
  });

  it('never announces the same result twice (also after a restart: the mark is stored)', async () => {
    const f = fakePlatform();
    const kv = memoryKv({ [`notif_sync_mark:${OWNER}`]: '2026-12-12T10:00:00.000Z' });
    const sales = [sale({ status: 'synced', syncedAt: '2026-12-12T11:00:00.000Z' })];
    await createNotificationController({ platform: f.platform, kv, now }).onSales({ ownerId: OWNER, sales, prefs: ON });
    await createNotificationController({ platform: f.platform, kv, now }).onSales({ ownerId: OWNER, sales, prefs: ON });
    expect(f.shown).toHaveLength(1);
  });

  it('stays quiet for a sale sent right after it was made (online sale)', async () => {
    const f = fakePlatform();
    const kv = memoryKv({ [`notif_sync_mark:${OWNER}`]: '2026-12-12T10:00:00.000Z' });
    const quick = sale({ status: 'synced', createdAt: '2026-12-12T11:00:00.000Z', syncedAt: '2026-12-12T11:00:03.000Z' });
    await createNotificationController({ platform: f.platform, kv, now }).onSales({ ownerId: OWNER, sales: [quick], prefs: ON });
    expect(f.shown).toHaveLength(0);
  });

  it('first time on the device: starts from now, never announces older history', async () => {
    const f = fakePlatform();
    const kv = memoryKv();
    const old = sale({ status: 'synced', syncedAt: '2026-12-12T11:00:00.000Z' });
    await createNotificationController({ platform: f.platform, kv, now }).onSales({ ownerId: OWNER, sales: [old], prefs: ON });
    expect(f.shown).toHaveLength(0);
    expect(kv.data.get(`notif_sync_mark:${OWNER}`)).toBe('2026-12-12T12:00:00.000Z');
  });

  it('global switch off, sync switch off or permission removed: nothing shown, and nothing replayed later', async () => {
    for (const [prefs, perm] of [
      [{ ...ON, enabled: false }, true],
      [{ ...ON, sync: false }, true],
      [ON, false],
    ] as const) {
      const f = fakePlatform({ granted: perm, canAskAgain: false });
      const kv = memoryKv({ [`notif_sync_mark:${OWNER}`]: '2026-12-12T10:00:00.000Z' });
      const sales = [sale({ status: 'synced', syncedAt: '2026-12-12T11:00:00.000Z' })];
      const c = createNotificationController({ platform: f.platform, kv, now });
      await c.onSales({ ownerId: OWNER, sales, prefs });
      expect(f.shown).toHaveLength(0);
      f.state.permission = { granted: true, canAskAgain: true };
      await c.onSales({ ownerId: OWNER, sales, prefs: ON });
      expect(f.shown).toHaveLength(0);
    }
  });
});

describe('action required notifications', () => {
  it('announces each refused sale once, with the count, and never changes the sale', async () => {
    const f = fakePlatform();
    const kv = memoryKv({ [`notif_sync_mark:${OWNER}`]: '2026-12-12T10:00:00.000Z' });
    const c = createNotificationController({ platform: f.platform, kv });
    const r1 = sale({ status: 'rejected', lastErrorMessage: 'La journée du 12/12/2026 est déjà clôturée.' });
    const before = JSON.stringify(r1);
    await c.onSales({ ownerId: OWNER, sales: [r1], prefs: ON });
    await c.onSales({ ownerId: OWNER, sales: [r1], prefs: ON });
    expect(f.shown).toEqual([
      { title: 'Action requise', body: 'Une vente n’a pas pu être synchronisée. Consultez les détails.', data: { kind: 'attention' } },
    ]);
    expect(JSON.stringify(r1)).toBe(before);
    const r2 = sale({ status: 'rejected' });
    const r3 = sale({ status: 'rejected' });
    await c.onSales({ ownerId: OWNER, sales: [r1, r2, r3], prefs: ON });
    expect(f.shown[1].body).toBe('2 ventes n’ont pas pu être synchronisées. 3 ventes sont à vérifier au total. Consultez les détails.');
    expect(f.shown[1].body).not.toMatch(/clôturée|DT/); // no sale detail in the notification
  });
});

describe('pending sales reminder', () => {
  const pend = (createdAt: string, status: LocalSale['status'] = 'pending') => sale({ status, createdAt });

  it('plans one reminder 2 h after the oldest waiting sale', () => {
    const a = pend('2026-12-12T09:00:00.000Z');
    const b = pend('2026-12-12T09:30:00.000Z');
    const plan = planPendingReminder({ sales: [b, a], prefs: ON, remindedFor: null, syncing: false, now: new Date('2026-12-12T09:45:00.000Z') });
    expect(plan).toMatchObject({ action: 'schedule', saleId: a.id });
    if (plan.action !== 'schedule') throw new Error();
    expect(plan.notification.at.toISOString()).toBe('2026-12-12T11:00:00.000Z');
    expect(plan.notification.body).toBe('2 ventes attendent encore d’être synchronisées. Ouvrez l’application avec une connexion Internet.');
  });
  it('nothing when no sale waits, when disabled, or when only refused sales remain', () => {
    const now = new Date('2026-12-12T12:00:00.000Z');
    expect(planPendingReminder({ sales: [], prefs: ON, remindedFor: null, syncing: false, now })).toEqual({ action: 'none' });
    expect(planPendingReminder({ sales: [pend('2026-12-12T11:00:00.000Z')], prefs: { ...ON, pendingReminder: false }, remindedFor: null, syncing: false, now })).toEqual({ action: 'none' });
    expect(planPendingReminder({ sales: [pend('2026-12-12T11:00:00.000Z')], prefs: { ...ON, enabled: false }, remindedFor: null, syncing: false, now })).toEqual({ action: 'none' });
    expect(planPendingReminder({ sales: [sale({ status: 'rejected' })], prefs: ON, remindedFor: null, syncing: false, now })).toEqual({ action: 'none' });
  });
  it('2 h already passed: one reminder now, not while a synchronisation is running, never twice', () => {
    const a = pend('2026-12-12T08:00:00.000Z');
    const now = new Date('2026-12-12T12:00:00.000Z');
    expect(planPendingReminder({ sales: [a], prefs: ON, remindedFor: null, syncing: true, now })).toEqual({ action: 'none' });
    expect(planPendingReminder({ sales: [a], prefs: ON, remindedFor: null, syncing: false, now })).toMatchObject({ action: 'now', saleId: a.id });
    expect(planPendingReminder({ sales: [a], prefs: ON, remindedFor: a.id, syncing: false, now })).toEqual({ action: 'none' });
  });
  it('a short network cut (synchronised within 2 h) never reminds: the reminder is cancelled', async () => {
    const f = fakePlatform();
    const kv = memoryKv();
    const c = createNotificationController({ platform: f.platform, kv, now: at('2026-12-12T09:10:00.000Z') });
    const a = pend('2026-12-12T09:00:00.000Z');
    await c.refreshPending({ ownerId: OWNER, sales: [a], prefs: ON, syncing: false });
    expect([...f.scheduled.keys()]).toEqual([`pending-${a.id}`]);
    await c.refreshPending({ ownerId: OWNER, sales: [{ ...a, status: 'synced', syncedAt: '2026-12-12T09:20:00.000Z' }], prefs: ON, syncing: false });
    expect(f.scheduled.size).toBe(0);
    expect(f.shown).toHaveLength(0);
  });
  it('refreshing again changes nothing (idempotent), and after it fired there is no second one', async () => {
    const f = fakePlatform();
    const kv = memoryKv();
    const a = pend('2026-12-12T09:00:00.000Z');
    const c1 = createNotificationController({ platform: f.platform, kv, now: at('2026-12-12T09:10:00.000Z') });
    await c1.refreshPending({ ownerId: OWNER, sales: [a], prefs: ON, syncing: false });
    await c1.refreshPending({ ownerId: OWNER, sales: [a], prefs: ON, syncing: false });
    expect(f.calls.schedule).toBe(1);
    f.scheduled.clear(); // the system delivered it at 11:00
    const c2 = createNotificationController({ platform: f.platform, kv, now: at('2026-12-12T12:00:00.000Z') });
    await c2.refreshPending({ ownerId: OWNER, sales: [a], prefs: ON, syncing: false });
    expect(f.shown).toHaveLength(0);
    expect(f.calls.schedule).toBe(1);
  });
});

describe('daily closing reminder', () => {
  it('uses Africa/Tunis time whatever the phone zone (22:00 Tunis = 21:00 UTC)', () => {
    expect(tunisInstant('2026-12-12', 22 * 60).toISOString()).toBe('2026-12-12T21:00:00.000Z');
    expect(tunisInstant('2026-07-01', 0).toISOString()).toBe('2026-06-30T23:00:00.000Z');
  });
  it('plans today and the next 6 days at the chosen time', () => {
    const plan = planClosingReminders({ prefs: ON, now: new Date('2026-12-12T10:00:00.000Z'), closedDates: new Set() });
    expect(plan.map((p) => p.id)).toEqual(['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'].map((d) => `closing-${d}`));
    expect(plan[0]).toMatchObject({ title: 'Rappel', body: 'Pensez à effectuer la clôture journalière.', data: { kind: 'closing', date: '2026-12-12' } });
  });
  it('skips a day already closed and a time already passed; never a past or duplicate reminder', () => {
    const closed = planClosingReminders({ prefs: ON, now: new Date('2026-12-12T10:00:00.000Z'), closedDates: new Set(['2026-12-12']) });
    expect(closed[0].id).toBe('closing-2026-12-13');
    const late = planClosingReminders({ prefs: ON, now: new Date('2026-12-12T21:30:00.000Z'), closedDates: new Set() });
    expect(late[0].id).toBe('closing-2026-12-13');
    expect(new Set(late.map((p) => p.id)).size).toBe(late.length);
  });
  it('Tunis day boundary: at 23:30 UTC on 11 Dec it is already 12 Dec in Tunis', () => {
    const plan = planClosingReminders({ prefs: { ...ON, closingMinutes: 60 }, now: new Date('2026-12-11T23:30:00.000Z'), closedDates: new Set() });
    expect(plan[0]).toMatchObject({ id: 'closing-2026-12-12' });
    expect(plan[0].at.toISOString()).toBe('2026-12-12T00:00:00.000Z');
  });
  it('disabled reminder or global switch off: nothing planned, existing ones cancelled', async () => {
    expect(planClosingReminders({ prefs: { ...ON, closingReminder: false }, now: new Date(), closedDates: new Set() })).toEqual([]);
    const f = fakePlatform();
    const c = createNotificationController({ platform: f.platform, kv: memoryKv(), now: at('2026-12-12T10:00:00.000Z') });
    await c.refreshClosing({ prefs: ON, closedDates: new Set() });
    expect(f.scheduled.size).toBe(7);
    await c.refreshClosing({ prefs: { ...ON, closingReminder: false }, closedDates: new Set() });
    expect(f.scheduled.size).toBe(0);
  });
  it('changing the time replaces the reminders; the same settings twice change nothing', async () => {
    const f = fakePlatform();
    const c = createNotificationController({ platform: f.platform, kv: memoryKv(), now: at('2026-12-12T10:00:00.000Z') });
    await c.refreshClosing({ prefs: ON, closedDates: new Set() });
    await c.refreshClosing({ prefs: ON, closedDates: new Set() });
    expect(f.calls.schedule).toBe(7);
    expect(f.calls.cancel).toBe(0);
    await c.refreshClosing({ prefs: { ...ON, closingMinutes: 21 * 60 }, closedDates: new Set() });
    expect(f.calls.cancel).toBe(7);
    expect(f.scheduled.get('closing-2026-12-12')?.at.toISOString()).toBe('2026-12-12T20:00:00.000Z');
    await c.refreshClosing({ prefs: ON, closedDates: new Set(['2026-12-12']) });
    expect(f.scheduled.has('closing-2026-12-12')).toBe(false);
  });
  it('cancelAll removes every reminder of the app (sign-out, notifications off)', async () => {
    const f = fakePlatform();
    const c = createNotificationController({ platform: f.platform, kv: memoryKv(), now: at('2026-12-12T10:00:00.000Z') });
    await c.refreshClosing({ prefs: ON, closedDates: new Set() });
    await c.cancelAll();
    expect(f.scheduled.size).toBe(0);
  });
});

describe('scheduling helpers', () => {
  const p = (id: string, iso: string, body = 'x'): PlannedNotification => ({ id, at: new Date(iso), title: 't', body, data: { kind: 'closing' } });
  it('reconcile cancels what changed or is obsolete and schedules only what is missing', () => {
    const desired = [p('closing-2026-12-12', '2026-12-12T21:00:00Z'), p('closing-2026-12-13', '2026-12-13T21:00:00Z')];
    const existing = [
      { id: 'closing-2026-12-12', at: Date.parse('2026-12-12T21:00:00Z'), body: 'x' },
      { id: 'closing-2026-12-13', at: Date.parse('2026-12-13T20:00:00Z'), body: 'x' },
      { id: 'closing-2026-12-11', at: Date.parse('2026-12-11T21:00:00Z'), body: 'x' },
    ];
    const r = reconcile(desired, existing);
    expect(r.cancel).toEqual(['closing-2026-12-13', 'closing-2026-12-11']);
    expect(r.schedule.map((s) => s.id)).toEqual(['closing-2026-12-13']);
    expect(reconcile(desired, desired.map((d) => ({ id: d.id, at: d.at.getTime(), body: d.body })))).toEqual({ cancel: [], schedule: [] });
  });
  it('only manages its own identifiers', () => {
    expect(isManagedId('closing-2026-12-12')).toBe(true);
    expect(isManagedId('pending-aaaaaaaa-0000-0000-0000-000000000001')).toBe(true);
    expect(isManagedId('something-else')).toBe(false);
  });
});

describe('tap navigation', () => {
  it('opens Synchronisation for sync, attention and pending notifications', () => {
    for (const kind of ['sync', 'attention', 'pending']) expect(routeForData({ kind })).toBe('/synchronisation');
  });
  it('opens Clôture on the reminder day, or today for a missing / future / malformed date', () => {
    expect(routeForData({ kind: 'closing', date: '2026-12-12' }, '2026-12-12')).toEqual({ pathname: '/cloture', params: { date: '2026-12-12' } });
    expect(routeForData({ kind: 'closing', date: '2026-12-20' }, '2026-12-12')).toBe('/cloture');
    expect(routeForData({ kind: 'closing', date: '../../login' }, '2026-12-12')).toBe('/cloture');
  });
  it('ignores anything else (no navigation to an unknown screen)', () => {
    for (const data of [null, undefined, 'x', 42, {}, { kind: 'admin' }, { kind: 'url', url: 'https://example.com' }]) {
      expect(routeForData(data, '2026-12-12')).toBeNull();
    }
  });
});

describe('notifications arriving while the app is open (offline included)', () => {
  const base = { pendingCount: 2, syncing: false, closedToday: false, today: '2026-12-12' };
  it('drops a pending reminder when nothing waits any more or a synchronisation is running', () => {
    expect(shouldPresent({ kind: 'pending' }, base)).toBe(true);
    expect(shouldPresent({ kind: 'pending' }, { ...base, pendingCount: 0 })).toBe(false);
    expect(shouldPresent({ kind: 'pending' }, { ...base, syncing: true })).toBe(false);
  });
  it('drops a closing reminder for a day that was closed meanwhile; offline (unknown) it is shown', () => {
    expect(shouldPresent({ kind: 'closing', date: '2026-12-12' }, { ...base, closedToday: true })).toBe(false);
    expect(shouldPresent({ kind: 'closing', date: '2026-12-12' }, base)).toBe(true);
    expect(shouldPresent({ kind: 'sync' }, base)).toBe(true);
  });
  it('offline: a reminder is planned from the device clock alone, without the server', async () => {
    const f = fakePlatform();
    const c = createNotificationController({ platform: f.platform, kv: memoryKv(), now: at('2026-12-12T10:00:00.000Z') });
    await c.refreshClosing({ prefs: ON, closedDates: new Set() });
    await c.refreshPending({ ownerId: OWNER, sales: [sale({ status: 'pending', createdAt: '2026-12-12T09:30:00.000Z' })], prefs: ON, syncing: false });
    expect(f.scheduled.size).toBe(8);
  });
});

describe('stock alerts (Phase 14)', () => {
  const product = (productId: string, quantity: number): StockItem => ({
    productId,
    name: 'Eau minérale',
    active: true,
    tracking: true,
    unit: 'bottle',
    quantityMilli: quantity * 1000,
    serverMilli: quantity * 1000,
    minMilli: 3000,
    perSaleMilli: 1000,
    purchasePriceMillimes: null,
  });

  it('announces each new condition once, also after a restart', async () => {
    const p = fakePlatform();
    const kv = memoryKv();
    const controller = createNotificationController({ platform: p.platform, kv });
    const see = (...items: StockItem[]) => controller.onStock({ ownerId: OWNER, items, prefs: ON });

    await see(product('a', 10), product('b', 10));
    expect(p.shown).toEqual([]);
    await see(product('a', 3), product('b', 10));
    expect(p.shown).toHaveLength(1);
    expect(p.shown[0]).toMatchObject({ title: 'Stock faible', data: { kind: 'stock' } });
    expect(p.shown[0].body).not.toContain('Eau'); // no product name on the lock screen
    await see(product('a', 2), product('b', 10)); // still low
    const restarted = createNotificationController({ platform: p.platform, kv });
    await restarted.onStock({ ownerId: OWNER, items: [product('a', 2), product('b', 10)], prefs: ON });
    expect(p.shown).toHaveLength(1);

    await see(product('a', 0), product('b', 1));
    expect(p.shown[1]).toMatchObject({
      title: 'Rupture de stock',
      body: '1 produit en rupture de stock et 1 produit en stock faible. Consultez la gestion du stock.',
    });
    await see(product('a', 20), product('b', 20));
    await see(product('a', 3), product('b', 20)); // restocked, then low again: a new alert
    expect(p.shown).toHaveLength(3);
  });

  it('stays silent when turned off, without replaying later', async () => {
    const p = fakePlatform();
    const controller = createNotificationController({ platform: p.platform, kv: memoryKv() });
    await controller.onStock({ ownerId: OWNER, items: [product('a', 0)], prefs: { ...ON, stock: false } });
    await controller.onStock({ ownerId: OWNER, items: [product('a', 0)], prefs: ON });
    expect(p.shown).toEqual([]);
  });

  it('opens the Stock screen when tapped', () => {
    expect(routeForData({ kind: 'stock' })).toBe('/stock');
  });
});
