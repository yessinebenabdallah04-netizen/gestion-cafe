/**
 * What to notify and when (owner's Phase 11). Pure functions, no Expo import:
 * fully unit-tested. The provider (NotificationsProvider.tsx) feeds them the
 * local sales (Phase 10), the preferences and the clock, then applies the
 * result with the platform API.
 *
 * Notifications never contain amounts, product names or other sale details.
 */
import { addDays, BUSINESS_TIMEZONE, toBusinessDate, type BusinessDate } from '@/lib/dates';
import type { LocalSale } from '@/lib/offline/store';

import type { NotificationPrefs } from './prefs';

export type NotificationKind = 'sync' | 'attention' | 'pending' | 'closing' | 'stock';

export type NotificationData = { kind: NotificationKind; date?: BusinessDate };

export type NotificationContent = { title: string; body: string; data: NotificationData };

/** A notification planned at a given time; `id` is stable so scheduling can be reconciled. */
export type PlannedNotification = NotificationContent & { id: string; at: Date };

/** A sale synchronised less than this after it was saved went out right away: no notification. */
export const SYNC_NOTIFY_MIN_WAIT_MS = 2 * 60_000;
/** Pending this long means more than a brief network cut: remind the owner. */
export const PENDING_REMINDER_AFTER_MS = 2 * 3600_000;
/** Closing reminders are planned this many days ahead (refreshed each time the app opens). */
export const CLOSING_DAYS_AHEAD = 7;

const plural = (n: number, one: string, many: string) => (n > 1 ? many : one);

// ---------- synchronisation success ----------

/**
 * Sales synchronised after `since` that had been waiting (saved offline or
 * sent after a failure). Sales sent right after being made are left out:
 * the owner already saw "Vente n° … enregistrée".
 */
export function waitedSyncedSales(sales: readonly LocalSale[], since: string): LocalSale[] {
  return sales.filter(
    (s) =>
      s.status === 'synced' &&
      s.syncedAt !== null &&
      s.syncedAt > since &&
      Date.parse(s.syncedAt) - Date.parse(s.createdAt) >= SYNC_NOTIFY_MIN_WAIT_MS,
  );
}

/** Latest synchronisation time among the sales (the new "already notified up to" mark). */
export function latestSyncedAt(sales: readonly LocalSale[], current: string): string {
  return sales.reduce((max, s) => (s.syncedAt && s.syncedAt > max ? s.syncedAt : max), current);
}

export function syncDoneContent(count: number): NotificationContent {
  return {
    title: 'Synchronisation terminée',
    body: `${count} ${plural(count, 'vente synchronisée', 'ventes synchronisées')}.`,
    data: { kind: 'sync' },
  };
}

// ---------- action required ----------

/** Refused sales not yet announced. */
export function newRejectedIds(sales: readonly LocalSale[], notified: readonly string[]): string[] {
  const seen = new Set(notified);
  return sales.filter((s) => s.status === 'rejected' && !seen.has(s.id)).map((s) => s.id);
}

/** Keeps only ids still refused (a list that cannot grow without end). */
export function keepNotified(sales: readonly LocalSale[], notified: readonly string[]): string[] {
  const rejected = new Set(sales.filter((s) => s.status === 'rejected').map((s) => s.id));
  return notified.filter((id) => rejected.has(id));
}

export function attentionContent(newCount: number, totalCount: number): NotificationContent {
  const lead =
    newCount > 1 ? `${newCount} ventes n’ont pas pu être synchronisées.` : 'Une vente n’a pas pu être synchronisée.';
  const total = totalCount > newCount ? ` ${totalCount} ventes sont à vérifier au total.` : '';
  return { title: 'Action requise', body: `${lead}${total} Consultez les détails.`, data: { kind: 'attention' } };
}

// ---------- stock alerts (Phase 14) ----------

/** Counts only, like the other notifications: product names stay in the app. */
export function stockContent(alerts: { low: number; out: number }): NotificationContent {
  const parts = [];
  if (alerts.out > 0) parts.push(`${alerts.out} ${plural(alerts.out, 'produit', 'produits')} en rupture de stock`);
  if (alerts.low > 0) parts.push(`${alerts.low} ${plural(alerts.low, 'produit', 'produits')} en stock faible`);
  return {
    title: alerts.out > 0 ? 'Rupture de stock' : 'Stock faible',
    body: `${parts.join(' et ')}. Consultez la gestion du stock.`,
    data: { kind: 'stock' },
  };
}

// ---------- pending sales reminder ----------

export function oldestPending(sales: readonly LocalSale[]): LocalSale | null {
  let oldest: LocalSale | null = null;
  for (const s of sales) {
    if ((s.status === 'pending' || s.status === 'syncing') && (!oldest || s.seq < oldest.seq)) oldest = s;
  }
  return oldest;
}

export function pendingCount(sales: readonly LocalSale[]): number {
  return sales.filter((s) => s.status === 'pending' || s.status === 'syncing').length;
}

export function pendingContent(count: number): NotificationContent {
  return {
    title: 'Ventes en attente',
    body: `${count} ${plural(count, 'vente attend', 'ventes attendent')} encore d’être synchronisée${count > 1 ? 's' : ''}. Ouvrez l’application avec une connexion Internet.`,
    data: { kind: 'pending' },
  };
}

export type PendingPlan =
  | { action: 'none' }
  /** Schedule (or keep) one reminder for the oldest waiting sale. */
  | { action: 'schedule'; saleId: string; notification: PlannedNotification }
  /** The 2 h already passed without a reminder (e.g. notifications just turned on): show one now. */
  | { action: 'now'; saleId: string; content: NotificationContent };

/**
 * One reminder per oldest waiting sale, 2 h after it was saved. `remindedFor`
 * is the sale a reminder was already planned or shown for: no second one.
 */
export function planPendingReminder(input: {
  sales: readonly LocalSale[];
  prefs: NotificationPrefs;
  remindedFor: string | null;
  syncing: boolean;
  now: Date;
}): PendingPlan {
  const { sales, prefs, remindedFor, syncing, now } = input;
  if (!prefs.enabled || !prefs.pendingReminder) return { action: 'none' };
  const oldest = oldestPending(sales);
  if (!oldest) return { action: 'none' };
  const at = new Date(Date.parse(oldest.createdAt) + PENDING_REMINDER_AFTER_MS);
  const content = pendingContent(pendingCount(sales));
  if (at.getTime() > now.getTime()) {
    return { action: 'schedule', saleId: oldest.id, notification: { ...content, id: `pending-${oldest.id}`, at } };
  }
  if (remindedFor === oldest.id || syncing) return { action: 'none' };
  return { action: 'now', saleId: oldest.id, content };
}

// ---------- daily closing reminder ----------

/** The instant at which the Africa/Tunis wall clock shows `date` at `minutes` after midnight. */
export function tunisInstant(date: BusinessDate, minutes: number): Date {
  const [y, m, d] = date.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  let guess = wall;
  for (let i = 0; i < 2; i++) guess = wall - tunisOffsetMs(new Date(guess));
  return new Date(guess);
}

const offsetFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TIMEZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function tunisOffsetMs(at: Date): number {
  const parts = Object.fromEntries(offsetFormatter.formatToParts(at).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

export function closingContent(date: BusinessDate): NotificationContent {
  return {
    title: 'Rappel',
    body: 'Pensez à effectuer la clôture journalière.',
    data: { kind: 'closing', date },
  };
}

/**
 * Closing reminders for today (if its time is still ahead and the day is not
 * closed) and the next days, at the chosen Tunis time. Never for a day that is
 * already closed, never in the past. The reminder only opens Clôture.
 */
export function planClosingReminders(input: {
  prefs: NotificationPrefs;
  now: Date;
  closedDates: ReadonlySet<string>;
}): PlannedNotification[] {
  const { prefs, now, closedDates } = input;
  if (!prefs.enabled || !prefs.closingReminder) return [];
  const today = toBusinessDate(now);
  const out: PlannedNotification[] = [];
  for (let i = 0; i < CLOSING_DAYS_AHEAD; i++) {
    const date = addDays(today, i);
    if (closedDates.has(date)) continue;
    const at = tunisInstant(date, prefs.closingMinutes);
    if (at.getTime() <= now.getTime()) continue;
    out.push({ ...closingContent(date), id: `closing-${date}`, at });
  }
  return out;
}

// ---------- scheduling ----------

export type ScheduledInfo = { id: string; at: number | null; body: string };

/**
 * What to cancel and what to (re)schedule so the system holds exactly
 * `desired` among the notifications this app manages. Same input twice = no
 * change (idempotent).
 */
export function reconcile(
  desired: readonly PlannedNotification[],
  existing: readonly ScheduledInfo[],
): { cancel: string[]; schedule: PlannedNotification[] } {
  const want = new Map(desired.map((n) => [n.id, n]));
  const have = new Map(existing.map((n) => [n.id, n]));
  const cancel: string[] = [];
  for (const e of existing) {
    const d = want.get(e.id);
    if (!d || e.at !== d.at.getTime() || e.body !== d.body) cancel.push(e.id);
  }
  const schedule = desired.filter((d) => {
    const e = have.get(d.id);
    return !e || cancel.includes(d.id);
  });
  return { cancel, schedule };
}

/** Our notification ids (never touch another kind of scheduled notification). */
export function isManagedId(id: string): boolean {
  return /^(closing-\d{4}-\d{2}-\d{2}|pending-[0-9a-f-]{36})$/.test(id);
}

// ---------- tap navigation ----------

export type NotificationRoute = '/synchronisation' | '/stock' | { pathname: '/cloture'; params: { date: BusinessDate } } | '/cloture';

/**
 * Where a tapped notification leads. Anything unexpected (unknown kind,
 * malformed or future date, data from elsewhere) leads nowhere.
 */
export function routeForData(data: unknown, today: BusinessDate = toBusinessDate()): NotificationRoute | null {
  if (!data || typeof data !== 'object') return null;
  const { kind, date } = data as { kind?: unknown; date?: unknown };
  if (kind === 'sync' || kind === 'attention' || kind === 'pending') return '/synchronisation';
  if (kind === 'stock') return '/stock';
  if (kind === 'closing') {
    if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today) {
      return { pathname: '/cloture', params: { date: date as BusinessDate } };
    }
    return '/cloture';
  }
  return null;
}

/** Should a notification arriving while the app is open still be shown? */
export function shouldPresent(
  data: unknown,
  state: { pendingCount: number; syncing: boolean; closedToday: boolean; today: BusinessDate },
): boolean {
  if (!data || typeof data !== 'object') return true;
  const { kind, date } = data as { kind?: unknown; date?: unknown };
  if (kind === 'pending') return state.pendingCount > 0 && !state.syncing;
  if (kind === 'closing') return !(date === state.today && state.closedToday);
  return true;
}
