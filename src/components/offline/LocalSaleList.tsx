import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Card } from '@/components/ui';
import { formatMillimes } from '@/lib/money';
import type { LocalSale } from '@/lib/offline/store';
import { formatSaleTime, itemCountLabel } from '@/lib/sales/messages';
import { colors, radius, spacing } from '@/theme';

import { LOCAL_STATUS, localSaleTitle } from './LocalSaleSheet';

/** Sales made on this device, with their synchronisation status. */
export function LocalSaleList({ sales, onOpen }: { sales: readonly LocalSale[]; onOpen: (sale: LocalSale) => void }) {
  return (
    <Card style={styles.list}>
      {sales.map((sale, i) => {
        const status = LOCAL_STATUS[sale.status];
        const day = sale.businessDate.split('-').reverse().join('/');
        return (
          <Pressable
            key={sale.id}
            accessibilityRole="button"
            accessibilityLabel={`${localSaleTitle(sale)}, ${day} ${formatSaleTime(sale.soldAt)}, ${formatMillimes(sale.totalMillimes)}, ${status.label}. Voir le détail`}
            onPress={() => onOpen(sale)}
            style={({ pressed }) => [styles.row, i > 0 && styles.rowBorder, pressed && styles.pressed]}>
            <View style={styles.flex}>
              <AppText variant="subheading">{localSaleTitle(sale)}</AppText>
              <View style={styles.subtitle}>
                <AppText variant="caption" color="textSecondary">
                  {day} {formatSaleTime(sale.soldAt)} · {itemCountLabel(sale.itemCount)}
                </AppText>
                <View style={[styles.badge, status.danger ? styles.badgeDanger : styles.badgeNeutral]}>
                  <AppText variant="caption" style={[styles.badgeText, { color: status.danger ? colors.danger : colors.textSecondary }]}>
                    {status.label}
                  </AppText>
                </View>
              </View>
            </View>
            <AppText variant="subheading" color={sale.status === 'synced' ? 'primary' : 'textSecondary'} style={styles.amount}>
              {formatMillimes(sale.totalMillimes)}
            </AppText>
            <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
          </Pressable>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { padding: 0, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 64, paddingVertical: spacing.md, paddingHorizontal: spacing.lg },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { opacity: 0.7 },
  flex: { flex: 1 },
  subtitle: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
  badge: { borderRadius: radius.pill, paddingHorizontal: spacing.sm },
  badgeNeutral: { backgroundColor: colors.surfaceMuted },
  badgeDanger: { backgroundColor: colors.dangerSoft },
  badgeText: { fontWeight: '700' },
  amount: { fontVariant: ['tabular-nums'] },
});
