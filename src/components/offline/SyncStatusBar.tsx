import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { countLabel, movementCountLabel, SYNC_STATE_LABELS, type SyncState } from '@/lib/offline/status';
import { colors, radius, spacing } from '@/theme';

const ICONS: Record<SyncState, keyof typeof Ionicons.glyphMap> = {
  offline: 'cloud-offline-outline',
  syncing: 'sync-outline',
  attention: 'alert-circle-outline',
  error: 'warning-outline',
  pending: 'time-outline',
  synced: 'cloud-done-outline',
};

/**
 * Connection and synchronisation state in one line; opens the Synchronisation
 * screen. `onlyWhenNeeded` hides it when everything is online and synchronised.
 */
export function SyncStatusBar({ onlyWhenNeeded = false }: { onlyWhenNeeded?: boolean }) {
  const { state, summary, movementSummary, online, dbError } = useOffline();
  if (onlyWhenNeeded && state === 'synced' && !dbError) return null;

  const danger = state === 'attention' || state === 'error' || dbError !== null;
  const good = state === 'synced' && !dbError;
  const parts = [online ? 'En ligne' : 'Hors ligne'];
  if (state !== 'offline') parts.push(SYNC_STATE_LABELS[state]);
  if (summary.pending > 0) parts.push(countLabel(summary.pending, 'pending'));
  if (summary.rejected > 0) parts.push(countLabel(summary.rejected, 'rejected'));
  if (movementSummary.pending > 0) parts.push(movementCountLabel(movementSummary.pending, 'pending'));
  if (movementSummary.rejected > 0) parts.push(movementCountLabel(movementSummary.rejected, 'rejected'));
  if (dbError) parts.push('Stockage local indisponible');
  const label = parts.join(' · ');
  const color = danger ? colors.danger : good ? colors.primary : colors.textSecondary;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push('/synchronisation')}
      accessibilityLabel={`${label}. Voir la synchronisation`}
      style={({ pressed }) => [
        styles.bar,
        danger ? styles.danger : good ? styles.good : styles.neutral,
        pressed && styles.pressed,
      ]}>
      <Ionicons name={ICONS[state]} size={18} color={color} />
      <View style={styles.flex}>
        <AppText variant="caption" style={[styles.text, { color }]}>
          {label}
        </AppText>
      </View>
      <Ionicons name="chevron-forward" size={16} color={color} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 40,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  good: { backgroundColor: colors.primarySoft, borderColor: 'transparent' },
  neutral: { backgroundColor: colors.surface, borderColor: colors.border },
  danger: { backgroundColor: colors.dangerSoft, borderColor: 'transparent' },
  pressed: { opacity: 0.8 },
  flex: { flex: 1 },
  text: { fontWeight: '700' },
});

/** Reminder under server figures: sales still on the device are not in them yet. */
export function PendingSalesNote() {
  const { summary } = useOffline();
  const n = summary.pending + summary.rejected;
  if (n === 0) return null;
  return (
    <AppText variant="caption" color="textSecondary">
      {n > 1
        ? `${n} ventes enregistrées sur cet appareil ne sont pas comptées ici (pas encore confirmées par le serveur).`
        : '1 vente enregistrée sur cet appareil n’est pas comptée ici (pas encore confirmée par le serveur).'}
    </AppText>
  );
}
