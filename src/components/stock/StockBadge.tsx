import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { STATUS_LABELS, stockStatus, type StockItem, type StockStatus } from '@/lib/stock/stock';
import { colors, radius, spacing } from '@/theme';

const LOOK: Record<StockStatus, { bg: string; fg: string; icon: keyof typeof Ionicons.glyphMap }> = {
  available: { bg: colors.brandSoft, fg: colors.brand, icon: 'checkmark-circle' },
  low: { bg: colors.surfaceMuted, fg: colors.textSecondary, icon: 'trending-down' },
  out: { bg: colors.dangerSoft, fg: colors.danger, icon: 'alert-circle' },
};

/** "Disponible", "Stock faible", "Rupture de stock": icon and text, never colour alone. */
export function StockBadge({ item }: { item: StockItem }) {
  const status = stockStatus(item);
  const look = LOOK[status];
  return (
    <View style={[styles.badge, { backgroundColor: look.bg }]}>
      <Ionicons name={look.icon} size={14} color={look.fg} />
      <AppText variant="caption" style={[styles.text, { color: look.fg }]}>
        {STATUS_LABELS[status]}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  text: { fontWeight: '700' },
});
