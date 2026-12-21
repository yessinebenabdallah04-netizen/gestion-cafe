/**
 * Notifications and reminders (owner's Phase 11), local only (no push
 * service). Mounted under OfflineProvider: it watches the device's sales
 * (Phase 10), keeps the closing reminders planned, and opens the right screen
 * when a notification is tapped.
 *
 * Nothing here asks for the permission on its own: only "Activer les
 * notifications" in Paramètres does.
 */
import { router } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Linking } from 'react-native';

import { useAuth } from '@/lib/auth/AuthProvider';
import { toBusinessDate } from '@/lib/dates';
import { useOffline } from '@/lib/offline/OfflineProvider';
import * as salesApi from '@/lib/sales/api';

import { createNotificationController, type EnableResult } from './controller';
import { listenToTaps, notificationPlatform, setForegroundHandler } from './expoPlatform';
import { DEFAULT_PREFS, parsePrefs, prefsKey, type NotificationPrefs } from './prefs';
import { pendingCount, routeForData, shouldPresent, type NotificationRoute } from './rules';

type PermissionView = 'unknown' | 'granted' | 'notGranted';

type NotificationsContextValue = {
  /** False on the web: the settings say notifications need the phone app. */
  available: boolean;
  loaded: boolean;
  prefs: NotificationPrefs;
  permission: PermissionView;
  /** Turns a preference on or off (turning the master switch on asks the permission once). */
  update: (patch: Partial<NotificationPrefs>) => Promise<EnableResult | null>;
  openSystemSettings: () => void;
  /** After a closing (Phase 8): today's reminder is removed. */
  dayClosed: (date: string) => void;
};

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { session, status } = useAuth();
  const ownerId = session?.user.id ?? null;
  const offline = useOffline();
  const { kv, localSales, syncing, online, stock } = offline;

  const controller = useMemo(
    () => (kv ? createNotificationController({ platform: notificationPlatform, kv }) : null),
    [kv],
  );

  const [prefsState, setPrefsState] = useState<{ ownerId: string | null; prefs: NotificationPrefs } | null>(null);
  const prefs = prefsState && prefsState.ownerId === ownerId ? prefsState.prefs : DEFAULT_PREFS;
  const loaded = prefsState !== null && prefsState.ownerId === ownerId;
  const [permission, setPermission] = useState<PermissionView>('unknown');
  const [closedToday, setClosedToday] = useState<{ date: string; closed: boolean } | null>(null);

  // Preferences restored from the device (after a restart too).
  useEffect(() => {
    if (!kv || !ownerId) return;
    let active = true;
    kv.get(prefsKey(ownerId)).then(
      (raw) => active && setPrefsState({ ownerId, prefs: parsePrefs(raw) }),
      () => active && setPrefsState({ ownerId, prefs: { ...DEFAULT_PREFS } }),
    );
    return () => {
      active = false;
    };
  }, [kv, ownerId]);

  // Permission as the system sees it now (it can be changed in the phone settings).
  const readPermission = useCallback(
    async (): Promise<PermissionView> => (!controller ? 'unknown' : (await controller.granted()) ? 'granted' : 'notGranted'),
    [controller],
  );
  const refreshPermission = useCallback(async () => {
    const value = await readPermission();
    setPermission(value);
  }, [readPermission]);

  // Is today already closed? Checked when online; offline the reminder stays planned.
  const readClosedToday = useCallback(async (): Promise<{ date: string; closed: boolean } | null> => {
    if (!ownerId || !online) return null;
    const today = toBusinessDate();
    try {
      return { date: today, closed: await salesApi.isDayClosed(today) };
    } catch {
      return null; // unknown: keep the previous answer
    }
  }, [ownerId, online]);

  useEffect(() => {
    let active = true;
    const check = () => {
      readPermission().then((value) => active && setPermission(value), () => undefined);
      readClosedToday().then((value) => active && value && setClosedToday(value), () => undefined);
    };
    check();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') check();
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [readPermission, readClosedToday]);

  // Sync success / "Action requise" notifications, and the pending reminder.
  // One evaluation at a time, so the same change is never announced twice.
  const chain = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (!controller || !ownerId || !loaded) return;
    chain.current = chain.current.then(async () => {
      try {
        await controller.onSales({ ownerId, sales: localSales, prefs });
        await controller.refreshPending({ ownerId, sales: localSales, prefs, syncing });
      } catch {
        // A notification problem must never disturb sales.
      }
    });
  }, [controller, ownerId, loaded, localSales, prefs, syncing, permission]);

  // Stock alerts (Phase 14), once this device has a stock copy; not during a
  // synchronisation, while the quantities are being refreshed.
  useEffect(() => {
    if (!controller || !ownerId || !loaded || syncing || !stock.updatedAt) return;
    chain.current = chain.current.then(async () => {
      try {
        await controller.onStock({ ownerId, items: stock.items, prefs });
      } catch {
        // Same rule: never disturb the rest of the app.
      }
    });
  }, [controller, ownerId, loaded, stock, prefs, syncing]);

  // Closing reminders for the next days, kept in line with the settings and today's closing.
  useEffect(() => {
    if (!controller || !ownerId || !loaded) return;
    const today = toBusinessDate();
    const closedDates = new Set(closedToday && closedToday.date === today && closedToday.closed ? [today] : []);
    controller.refreshClosing({ prefs, closedDates }).catch(() => undefined);
  }, [controller, ownerId, loaded, prefs, closedToday, permission]);

  // Signed out: nothing stays planned for the previous account.
  useEffect(() => {
    if (status === 'signedOut' && controller) controller.cancelAll().catch(() => undefined);
  }, [status, controller]);

  // While the app is open, drop reminders that no longer apply.
  const live = useRef({ pendingCount: 0, syncing: false, closedToday: false, today: toBusinessDate() });
  useEffect(() => {
    const today = toBusinessDate();
    live.current = {
      pendingCount: pendingCount(localSales),
      syncing,
      closedToday: closedToday?.date === today && closedToday.closed,
      today,
    };
  }, [localSales, syncing, closedToday]);
  useEffect(() => {
    setForegroundHandler((data) => shouldPresent(data, live.current));
  }, []);

  // Tapped notification → its screen, once signed in; anything unexpected is ignored.
  const [pendingRoute, setPendingRoute] = useState<NotificationRoute | null>(null);
  const handledTaps = useRef(new Set<string>());
  useEffect(
    () =>
      listenToTaps((data, id) => {
        if (handledTaps.current.has(id)) return;
        handledTaps.current.add(id);
        const route = routeForData(data);
        if (route) setPendingRoute(route);
      }),
    [],
  );
  useEffect(() => {
    if (!pendingRoute || status !== 'signedIn') return;
    // Let the navigator mount the protected screens first (cold start).
    const timer = setTimeout(() => {
      try {
        router.push(pendingRoute);
      } catch {
        // Navigator not ready: the owner lands on the home screen instead.
      }
      setPendingRoute(null);
    }, 300);
    return () => clearTimeout(timer);
  }, [pendingRoute, status]);

  const update = useCallback(
    async (patch: Partial<NotificationPrefs>): Promise<EnableResult | null> => {
      if (!kv || !ownerId || !controller) return null;
      let result: EnableResult | null = null;
      if (patch.enabled === true) {
        result = await controller.requestEnable();
        await refreshPermission();
        if (!result.ok) return result; // stays off
      }
      const next = { ...prefs, ...patch };
      await kv.set(prefsKey(ownerId), JSON.stringify(next));
      setPrefsState({ ownerId, prefs: next });
      if (!next.enabled) await controller.cancelAll();
      return result;
    },
    [kv, ownerId, controller, prefs, refreshPermission],
  );

  const dayClosed = useCallback((date: string) => setClosedToday({ date, closed: true }), []);

  const value = useMemo<NotificationsContextValue>(
    () => ({
      available: notificationPlatform.available,
      loaded,
      prefs,
      permission,
      update,
      openSystemSettings: () => void Linking.openSettings().catch(() => undefined),
      dayClosed,
    }),
    [loaded, prefs, permission, update, dayClosed],
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications(): NotificationsContextValue {
  const value = useContext(NotificationsContext);
  if (!value) throw new Error('useNotifications doit être utilisé dans NotificationsProvider');
  return value;
}

/** Optional (screens tested without the provider). */
export function useNotificationsOptional(): NotificationsContextValue | null {
  return useContext(NotificationsContext);
}
