import { StyleSheet, View } from 'react-native';

import { AppText, StatCard } from '@/components/ui';
import { formatMillimes } from '@/lib/money';
import type { Kpis } from '@/lib/stats/report';
import { spacing } from '@/theme';

import { ChangeBadge } from './ChangeBadge';

/** Revenue (highlighted), number of sales, average sale, items sold, cancelled sales. */
export function KpiGrid({
  kpis,
  comparison,
  revenueLabel,
  previousLabel,
}: {
  kpis: Kpis;
  /** "vs hier", "vs semaine précédente", … */
  comparison: string;
  revenueLabel: string;
  /** "Hier", "Période précédente", … */
  previousLabel: string;
}) {
  return (
    <View style={styles.wrap}>
      <View style={styles.grid}>
        <StatCard
          label={revenueLabel}
          value={formatMillimes(kpis.revenue)}
          icon="cash-outline"
          highlight
          footer={
            <View style={styles.footer}>
              <ChangeBadge change={kpis.revenueChange} label={comparison} />
              <AppText variant="caption" color="textSecondary">
                {previousLabel} : {formatMillimes(kpis.previousRevenue)}
              </AppText>
            </View>
          }
        />
      </View>
      <View style={styles.grid}>
        <StatCard
          label="Ventes"
          value={String(kpis.sales)}
          icon="receipt-outline"
          footer={<ChangeBadge change={kpis.salesChange} label={comparison} />}
        />
        <StatCard
          label="Panier moyen"
          value={formatMillimes(kpis.average)}
          icon="calculator-outline"
          footer={<ChangeBadge change={kpis.averageChange} label={comparison} />}
        />
        <StatCard
          label="Articles vendus"
          value={String(kpis.items)}
          icon="cafe-outline"
          footer={<ChangeBadge change={kpis.itemsChange} label={comparison} />}
        />
        <StatCard
          label="Ventes annulées"
          value={String(kpis.cancelled)}
          icon="close-circle-outline"
          footer={
            <AppText variant="caption" color="textSecondary">
              Non comptées dans le chiffre d’affaires
            </AppText>
          }
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  footer: { gap: spacing.xs },
});
