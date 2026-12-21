/**
 * Notification preferences (owner's Phase 11). Kept on this device in the
 * local SQLite database (meta table), one set per owner: notifications are a
 * property of the phone (permission, schedule), so they are not sent to the
 * server.
 */
export type NotificationPrefs = {
  /** Master switch. Off until the owner turns it on (the permission is asked then). */
  enabled: boolean;
  sync: boolean;
  /** Low or out-of-stock products (Phase 14). */
  stock: boolean;
  pendingReminder: boolean;
  closingReminder: boolean;
  /** Africa/Tunis time of the closing reminder, minutes after midnight (0–1439). */
  closingMinutes: number;
};

export const DEFAULT_PREFS: NotificationPrefs = {
  enabled: false,
  sync: true,
  stock: true,
  pendingReminder: true,
  closingReminder: true,
  closingMinutes: 22 * 60,
};

export const CLOSING_STEP_MINUTES = 15;

export function prefsKey(ownerId: string): string {
  return `notif_prefs:${ownerId}`;
}

/** Reads stored preferences; anything missing or invalid falls back to the default. */
export function parsePrefs(raw: string | null): NotificationPrefs {
  if (!raw) return { ...DEFAULT_PREFS };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_PREFS };
  }
  if (!value || typeof value !== 'object') return { ...DEFAULT_PREFS };
  const v = value as Record<string, unknown>;
  const bool = (key: keyof NotificationPrefs) =>
    typeof v[key] === 'boolean' ? (v[key] as boolean) : (DEFAULT_PREFS[key] as boolean);
  const minutes = v.closingMinutes;
  return {
    enabled: bool('enabled'),
    sync: bool('sync'),
    stock: bool('stock'),
    pendingReminder: bool('pendingReminder'),
    closingReminder: bool('closingReminder'),
    closingMinutes:
      typeof minutes === 'number' && Number.isInteger(minutes) && minutes >= 0 && minutes < 24 * 60
        ? minutes
        : DEFAULT_PREFS.closingMinutes,
  };
}

/** "22:00" */
export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Moves the reminder time by a step, wrapping around midnight. */
export function shiftMinutes(minutes: number, delta: number): number {
  return (((minutes + delta) % 1440) + 1440) % 1440;
}
