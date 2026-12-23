import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Badge, Button, Card, EmptyState } from '@/components/ui';
import { formatMillimes } from '@/lib/money';
import { formatMargin, profitOf, RELIABILITY_LABELS, soldCostText, soldMissingText, sortByProfit, type ProfitRow, type Reliability } from '@/lib/profit/report';
import { colors, spacing } from '@/theme';

const COLLAPSED = 8;

const LOOK = {
  complete: { icon: 'checkmark-circle', tone: 'good' },
  partial: { icon: 'pie-chart-outline', tone: 'neutral' },
  unknown: { icon: 'help-circle-outline', tone: 'danger' },
  none: { icon: 'remove-outline', tone: 'neutral' },
} as const;

export function ReliabilityBadge({ value }: { value: Reliability }) {
  return <Badge label={RELIABILITY_LABELS[value]} {...LOOK[value]} />;
}

/** Products or categories: quantity, revenue, known cost, profit, margin and how reliable they are. */
export function ProfitRowList({ rows, showCategory }: { rows: readonly ProfitRow[]; showCategory: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const sorted = sortByProfit(rows);
  if (sorted.length === 0) {
    return (
      <Card>
        <EmptyState icon="cafe-outline" title="Aucune vente sur cette période" />
      </Card>
    );
  }
  return (
    <Card style={styles.list}>
      {(expanded ? sorted : sorted.slice(0, COLLAPSED)).map((row, i) => {
        const p = profitOf(row);
        return (
          <View key={row.id} style={[styles.row, i > 0 && styles.border]}>
            <View style={styles.head}>
              <View style={styles.flex}>
                <AppText variant="subheading">{row.name}</AppText>
                <AppText variant="caption" color="textSecondary">
                  {showCategory && row.category ? `${row.category} · ` : ''}
                  {row.quantity} vendu{row.quantity > 1 ? 's' : ''}
                </AppText>
              </View>
              <ReliabilityBadge value={p.reliability} />
            </View>
            <View style={styles.cells}>
              <Cell label="Chiffre d’affaires" value={formatMillimes(row.revenue)} />
              <Cell label="Coût" value={soldCostText(row)} />
              <Cell
                label={p.reliability === 'partial' ? 'Bénéfice partiel' : 'Bénéfice brut'}
                value={p.profit === null ? 'Non calculable' : formatMillimes(p.profit)}
                danger={p.profit !== null && p.profit < 0}
              />
              <Cell label="Marge" value={formatMargin(p.marginBp)} />
            </View>
            {p.unknownRevenue > 0 ? (
              <AppText variant="caption" color="textSecondary">
                {soldMissingText(row)} ({formatMillimes(p.unknownRevenue)} de ventes)
                {p.reliability === 'partial' ? `. Bénéfice calculé sur ${row.knownQuantity} vendu${row.knownQuantity > 1 ? 's' : ''} sur ${row.quantity}.` : ''}
              </AppText>
            ) : null}
          </View>
        );
      })}
      {sorted.length > COLLAPSED ? (
        <Button
          label={expanded ? 'Afficher moins' : `Afficher les ${sorted.length} lignes`}
          variant="ghost"
          icon={expanded ? 'chevron-up' : 'chevron-down'}
          onPress={() => setExpanded((e) => !e)}
          fullWidth
        />
      ) : null}
    </Card>
  );
}

function Cell({ label, value, danger = false }: { label: string; value: string; danger?: boolean }) {
  return (
    <View style={styles.cell} accessible accessibilityLabel={`${label} : ${value}`}>
      <AppText variant="caption" color="textSecondary">
        {label}
      </AppText>
      <AppText variant="subheading" color={danger ? 'danger' : 'text'} style={styles.amount}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { padding: 0, gap: 0 },
  row: { gap: spacing.sm, padding: spacing.md },
  border: { borderTopWidth: 1, borderTopColor: colors.border },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  flex: { flex: 1 },
  cells: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.sm },
  cell: { width: '50%', paddingRight: spacing.sm },
  amount: { fontVariant: ['tabular-nums'] },
});
