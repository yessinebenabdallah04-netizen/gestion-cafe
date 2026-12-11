import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { formatMillimes } from '@/lib/money';
import { formatShare } from '@/lib/stats/report';
import { colors, radius, spacing } from '@/theme';

type ShareRowProps = {
  rank?: number;
  name: string;
  detail: string;
  revenue: number;
  shareBp: number;
  /** Highlight rows without any sale. */
  unsold?: boolean;
};

/** One product or category: name, quantity, revenue and its share of revenue as a bar. */
export function ShareRow({ rank, name, detail, revenue, shareBp, unsold = false }: ShareRowProps) {
  const share = formatShare(shareBp);
  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={`${rank ? `${rank}. ` : ''}${name}, ${detail}, ${formatMillimes(revenue)}, ${share} du chiffre d’affaires`}>
      <View style={styles.top}>
        <View style={styles.name}>
          <AppText variant="subheading" numberOfLines={1}>
            {rank ? `${rank}. ` : ''}
            {name}
          </AppText>
          <AppText variant="caption" color="textSecondary" numberOfLines={1}>
            {detail}
          </AppText>
        </View>
        <View style={styles.amounts}>
          <AppText variant="subheading">{formatMillimes(revenue)}</AppText>
          <AppText variant="caption" color={unsold ? 'danger' : 'textSecondary'}>
            {unsold ? 'Aucune vente' : share}
          </AppText>
        </View>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${shareBp / 100}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs, paddingVertical: spacing.sm },
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  name: { flex: 1, minWidth: 0 },
  amounts: { alignItems: 'flex-end' },
  track: { height: 6, borderRadius: radius.pill, backgroundColor: colors.primarySoft, overflow: 'hidden' },
  fill: { height: 6, borderRadius: radius.pill, backgroundColor: colors.primary },
});
