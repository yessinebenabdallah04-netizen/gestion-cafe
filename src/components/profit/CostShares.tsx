import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { UNKNOWN_COST } from '@/lib/money';
import { costShares, withMissing, type ProfitReport } from '@/lib/profit/report';
import { formatShare } from '@/lib/stats/report';
import { colors, radius, spacing } from '@/theme';

/** No share for a cost that is unknown: "0 %" would read as "nothing". */
const shareOf = (r: { text: string; shareBp: number }) => (r.text === UNKNOWN_COST ? '—' : formatShare(r.shareBp));

/** Where the known cost of the goods that left the stock went. */
export function CostShares({ report }: { report: ProfitReport }) {
  const rows = costShares(report);
  if (rows.every((r) => r.cost === 0)) {
    return <AppText color="textSecondary">Aucun coût connu sur cette période.</AppText>;
  }
  return (
    <View style={styles.wrap}>
      {rows.map((r) => (
        <View key={r.key} style={styles.row} accessible accessibilityLabel={`${r.label} : ${withMissing(r.text, r.missing)}, ${shareOf(r)}`}>
          <View style={styles.line}>
            <AppText style={styles.flex}>{r.label}</AppText>
            <AppText variant="subheading" style={styles.amount}>
              {r.text}
            </AppText>
            <AppText variant="caption" color="textSecondary" style={styles.share}>
              {shareOf(r)}
            </AppText>
          </View>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${r.shareBp / 100}%` }]} />
          </View>
          {r.missing ? (
            <AppText variant="caption" color="textSecondary">
              {r.missing}
            </AppText>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
  row: { gap: spacing.xs },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  flex: { flex: 1 },
  amount: { fontVariant: ['tabular-nums'] },
  share: { width: 56, textAlign: 'right' },
  track: { height: 6, borderRadius: radius.pill, backgroundColor: colors.primarySoft, overflow: 'hidden' },
  fill: { height: 6, borderRadius: radius.pill, backgroundColor: colors.brand },
});
