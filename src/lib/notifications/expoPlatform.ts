/**
 * The real notification platform: expo-notifications (local notifications
 * only, no push service, no server). Android and iOS; on the web the module
 * cannot show notifications, so the app reports them as unavailable.
 */
import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { Platform } from 'react-native';

import type { NotificationPlatform } from './platform';
import { isManagedId, type NotificationContent, type PlannedNotification, type ScheduledInfo } from './rules';
import { UNAVAILABLE_PLATFORM } from './platform';

const CHANNEL_SYNC = 'synchronisation';
const CHANNEL_REMINDERS = 'rappels';
const CHANNEL_STOCK = 'stock';

function channelFor(kind: unknown): string {
  if (kind === 'stock') return CHANNEL_STOCK;
  return kind === 'closing' || kind === 'pending' ? CHANNEL_REMINDERS : CHANNEL_SYNC;
}

function toPermission(status: Notifications.NotificationPermissionsStatus) {
  const iosProvisional = status.ios?.status === IosAuthorizationStatus.PROVISIONAL;
  return { granted: status.granted || iosProvisional, canAskAgain: status.canAskAgain };
}

const expoPlatform: NotificationPlatform = {
  available: true,
  async getPermission() {
    return toPermission(await Notifications.getPermissionsAsync());
  },
  async requestPermission() {
    return toPermission(
      await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: false, allowSound: true } }),
    );
  },
  async ensureChannels() {
    if (Platform.OS !== 'android') return;
    await Notifications.setNotificationChannelAsync(CHANNEL_SYNC, {
      name: 'Synchronisation des ventes',
      description: 'Ventes synchronisées ou à vérifier.',
      importance: AndroidImportance.DEFAULT,
    });
    await Notifications.setNotificationChannelAsync(CHANNEL_REMINDERS, {
      name: 'Rappels',
      description: 'Rappel de clôture journalière et ventes en attente.',
      importance: AndroidImportance.DEFAULT,
    });
    await Notifications.setNotificationChannelAsync(CHANNEL_STOCK, {
      name: 'Alertes de stock',
      description: 'Produits en stock faible ou en rupture.',
      importance: AndroidImportance.DEFAULT,
    });
  },
  async presentNow(content: NotificationContent) {
    await Notifications.scheduleNotificationAsync({
      content: { title: content.title, body: content.body, data: content.data },
      trigger: Platform.OS === 'android' ? { channelId: channelFor(content.data.kind) } : null,
    });
  },
  async schedule(n: PlannedNotification) {
    await Notifications.scheduleNotificationAsync({
      identifier: n.id,
      // `at` is kept in the data so the schedule can be compared later (the
      // trigger read back from the system differs between Android and iOS).
      content: { title: n.title, body: n.body, data: { ...n.data, at: n.at.getTime() } },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: n.at,
        ...(Platform.OS === 'android' ? { channelId: channelFor(n.data.kind) } : {}),
      },
    });
  },
  async cancel(id: string) {
    await Notifications.cancelScheduledNotificationAsync(id);
  },
  async listScheduled(): Promise<ScheduledInfo[]> {
    const all = await Notifications.getAllScheduledNotificationsAsync();
    return all
      .filter((r) => isManagedId(r.identifier))
      .map((r) => {
        const at = (r.content.data as { at?: unknown } | null)?.at;
        return { id: r.identifier, at: typeof at === 'number' ? at : null, body: r.content.body ?? '' };
      });
  },
};

export const notificationPlatform: NotificationPlatform = Platform.OS === 'web' ? UNAVAILABLE_PLATFORM : expoPlatform;

/** Decides, when a notification arrives while the app is open, whether to show it. */
export function setForegroundHandler(shouldShow: (data: unknown) => boolean) {
  if (Platform.OS === 'web') return;
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const show = shouldShow(notification.request.content.data);
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: false, shouldSetBadge: false };
    },
  });
}

/** Taps on notifications: the one that opened the app (if any) and the next ones. */
export function listenToTaps(onTap: (data: unknown, id: string) => void): () => void {
  if (Platform.OS === 'web') return () => undefined;
  let active = true;
  Notifications.getLastNotificationResponseAsync()
    .then((response) => {
      if (active && response) {
        onTap(response.notification.request.content.data, response.notification.request.identifier);
        void Notifications.clearLastNotificationResponseAsync();
      }
    })
    .catch(() => undefined);
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    onTap(response.notification.request.content.data, response.notification.request.identifier);
    void Notifications.clearLastNotificationResponseAsync();
  });
  return () => {
    active = false;
    sub.remove();
  };
}
