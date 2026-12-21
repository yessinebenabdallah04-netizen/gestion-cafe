/**
 * Applies the notification rules (rules.ts) with a platform (expo or fake) and
 * a small key/value store (the local SQLite meta table). No React: tested
 * with fakes. Every method is safe to call often: it only notifies or
 * (re)schedules what changed.
 */
import type { LocalSale } from '@/lib/offline/store';
import { alertStates, newAlerts, type AlertStates, type StockItem } from '@/lib/stock/stock';

import type { NotificationPlatform } from './platform';
import type { NotificationPrefs } from './prefs';
import {
  attentionContent,
  isManagedId,
  keepNotified,
  latestSyncedAt,
  newRejectedIds,
  planClosingReminders,
  planPendingReminder,
  reconcile,
  stockContent,
  syncDoneContent,
  waitedSyncedSales,
  type PlannedNotification,
} from './rules';

export type KeyValue = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
};

export type EnableResult =
  | { ok: true }
  | { ok: false; reason: 'unavailable' | 'denied' | 'blocked' };

const PERMISSION_ASKED = 'notif_permission_asked';

export function createNotificationController(deps: { platform: NotificationPlatform; kv: KeyValue; now?: () => Date }) {
  const { platform, kv } = deps;
  const now = deps.now ?? (() => new Date());

  async function granted(): Promise<boolean> {
    if (!platform.available) return false;
    try {
      return (await platform.getPermission()).granted;
    } catch {
      return false;
    }
  }

  /**
   * Called when the owner turns notifications on (never at start-up). Asks
   * the system once; after a refusal it does not ask again and the owner is
   * sent to the phone settings instead.
   */
  async function requestEnable(): Promise<EnableResult> {
    if (!platform.available) return { ok: false, reason: 'unavailable' };
    await platform.ensureChannels();
    const current = await platform.getPermission();
    if (current.granted) return { ok: true };
    const asked = (await kv.get(PERMISSION_ASKED)) === '1';
    if (asked || !current.canAskAgain) return { ok: false, reason: 'blocked' };
    await kv.set(PERMISSION_ASKED, '1');
    const answer = await platform.requestPermission();
    return answer.granted ? { ok: true } : { ok: false, reason: 'denied' };
  }

  /** Success and "Action requise" notifications for what changed in the local sales. */
  async function onSales(input: { ownerId: string; sales: readonly LocalSale[]; prefs: NotificationPrefs }) {
    const { ownerId, sales, prefs } = input;
    const allowed = prefs.enabled && prefs.sync && (await granted());

    // Success: sales that had been waiting and were synchronised after the last mark.
    const markKey = `notif_sync_mark:${ownerId}`;
    const mark = await kv.get(markKey);
    if (mark === null) {
      // First time on this device: start from now, never announce older history.
      await kv.set(markKey, latestSyncedAt(sales, now().toISOString()));
    } else {
      const waited = waitedSyncedSales(sales, mark);
      const next = latestSyncedAt(sales, mark);
      if (next !== mark) await kv.set(markKey, next); // advanced even when muted: no replay later
      if (allowed && waited.length > 0) await platform.presentNow(syncDoneContent(waited.length));
    }

    // Action required: refused sales announced once each.
    const listKey = `notif_attention:${ownerId}`;
    const notified = parseIds(await kv.get(listKey));
    const fresh = newRejectedIds(sales, notified);
    if (allowed && fresh.length > 0) {
      const total = sales.filter((s) => s.status === 'rejected').length;
      await platform.presentNow(attentionContent(fresh.length, total));
      await kv.set(listKey, JSON.stringify([...keepNotified(sales, notified), ...fresh]));
    } else {
      const kept = keepNotified(sales, notified);
      if (kept.length !== notified.length) await kv.set(listKey, JSON.stringify(kept));
    }
  }

  /**
   * Low / out-of-stock alerts. The conditions already announced are kept on
   * the device, so an unchanged one is never announced twice, also after a
   * restart; they are updated even when muted (no replay later).
   */
  async function onStock(input: { ownerId: string; items: readonly StockItem[]; prefs: NotificationPrefs }) {
    const key = `notif_stock:${input.ownerId}`;
    const raw = await kv.get(key);
    const known = parseAlerts(raw);
    const current = alertStates(input.items);
    const next = JSON.stringify(current);
    if (next === raw) return;
    const fresh = newAlerts(known, current);
    await kv.set(key, next); // before showing: a failure must not repeat the alert
    if (fresh.low + fresh.out > 0 && input.prefs.enabled && input.prefs.stock && (await granted())) {
      await platform.ensureChannels(); // the stock channel is new for phones that enabled notifications earlier
      await platform.presentNow(stockContent(fresh));
    }
  }

  /** One reminder for sales still waiting after 2 h; cancelled as soon as nothing waits. */
  async function refreshPending(input: {
    ownerId: string;
    sales: readonly LocalSale[];
    prefs: NotificationPrefs;
    syncing: boolean;
  }) {
    if (!platform.available) return;
    const key = `notif_pending_for:${input.ownerId}`;
    const ok = await granted();
    const plan = ok
      ? planPendingReminder({ ...input, remindedFor: await kv.get(key), now: now() })
      : ({ action: 'none' } as const);
    const desired: PlannedNotification[] = plan.action === 'schedule' ? [plan.notification] : [];
    await apply('pending-', desired);
    if (plan.action === 'schedule') await kv.set(key, plan.saleId);
    if (plan.action === 'now') {
      await platform.presentNow(plan.content);
      await kv.set(key, plan.saleId);
    }
  }

  /** Daily closing reminders for the next days at the chosen Tunis time, skipping closed days. */
  async function refreshClosing(input: { prefs: NotificationPrefs; closedDates: ReadonlySet<string> }) {
    if (!platform.available) return;
    const desired = (await granted()) ? planClosingReminders({ ...input, now: now() }) : [];
    await apply('closing-', desired);
  }

  /** Removes every reminder this app planned (notifications turned off, sign-out). */
  async function cancelAll() {
    if (!platform.available) return;
    await apply('closing-', []);
    await apply('pending-', []);
  }

  async function apply(prefix: string, desired: PlannedNotification[]) {
    const existing = (await platform.listScheduled()).filter((n) => n.id.startsWith(prefix) && isManagedId(n.id));
    const { cancel, schedule } = reconcile(desired, existing);
    for (const id of cancel) await platform.cancel(id);
    for (const n of schedule) await platform.schedule(n);
  }

  return { requestEnable, onSales, onStock, refreshPending, refreshClosing, cancelAll, granted };
}

export type NotificationController = ReturnType<typeof createNotificationController>;

function parseIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function parseAlerts(raw: string | null): AlertStates {
  try {
    const value: unknown = JSON.parse(raw ?? '{}');
    return value && typeof value === 'object' ? (value as AlertStates) : {};
  } catch {
    return {};
  }
}
