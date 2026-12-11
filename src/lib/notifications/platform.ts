/** What the notification logic needs from the system (real one in expoPlatform.ts, fake in tests). */
import type { NotificationContent, PlannedNotification, ScheduledInfo } from './rules';

export type PermissionState = { granted: boolean; canAskAgain: boolean };

export type NotificationPlatform = {
  /** False on the web (and wherever the native module is missing): everything else then does nothing. */
  available: boolean;
  getPermission(): Promise<PermissionState>;
  requestPermission(): Promise<PermissionState>;
  /** Android channels (must exist before the Android 13+ permission prompt). */
  ensureChannels(): Promise<void>;
  presentNow(content: NotificationContent): Promise<void>;
  schedule(notification: PlannedNotification): Promise<void>;
  cancel(id: string): Promise<void>;
  /** Only the notifications this app manages (see isManagedId). */
  listScheduled(): Promise<ScheduledInfo[]>;
};

export const UNAVAILABLE_PLATFORM: NotificationPlatform = {
  available: false,
  getPermission: async () => ({ granted: false, canAskAgain: false }),
  requestPermission: async () => ({ granted: false, canAskAgain: false }),
  ensureChannels: async () => undefined,
  presentNow: async () => undefined,
  schedule: async () => undefined,
  cancel: async () => undefined,
  listScheduled: async () => [],
};
