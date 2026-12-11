import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { formatChange, type Change } from '@/lib/stats/report';
import { colors, spacing } from '@/theme';

const ICONS = { up: 'arrow-up', down: 'arrow-down', same: 'swap-horizontal', new: 'sparkles-outline' } as const;

/** "↑ +12,5 % vs veille". Green when up, red when down, brown otherwise. */
export function ChangeBadge({ change, label }: { change: Change; label: string }) {
  if (change.kind === 'none') {
    return (
      <AppText variant="caption" color="textSecondary">
        Aucune vente à comparer
      </AppText>
    );
  }
  const color = change.kind === 'up' ? colors.primary : change.kind === 'down' ? colors.danger : colors.textSecondary;
  const text = formatChange(change);
  const spoken =
    change.kind === 'up'
      ? `en hausse de ${text.slice(1)}`
      : change.kind === 'down'
        ? `en baisse de ${text.slice(1)}`
        : change.kind === 'new'
          ? 'aucune vente sur la période précédente'
          : 'stable';
  return (
    <View style={styles.row} accessible accessibilityLabel={`${spoken}, ${label}`}>
      <Ionicons name={ICONS[change.kind]} size={14} color={color} />
      <AppText variant="caption" style={[styles.value, { color }]}>
        {text}
      </AppText>
      <AppText variant="caption" color="textSecondary">
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap' },
  value: { fontWeight: '700' },
});
