import { StyleSheet, View } from 'react-native';

import { AppText, Button, Card } from '@/components/ui';
import { formatMillimes } from '@/lib/money';
import type { HistorySummary, ProductChoice } from '@/lib/sales/filters';
import { colors, spacing } from '@/theme';

/** Totals of every sale matching the filters (computed by the database, not only the loaded page). */
export function HistorySummaryCard({
  summary,
  error,
  product,
  onRetry,
}: {
  summary: HistorySummary | null;
  error: string | null;
  product: ProductChoice | null;
  onRetry: () => void;
}) {
  if (error) {
    return (
      <Card tone="muted">
        <AppText color="danger">{error}</AppText>
        <Button label="Réessayer" variant="secondary" icon="refresh" onPress={onRetry} />
      </Card>
    );
  }
  if (!summary) {
    return (
      <Card tone="muted">
        <AppText color="textSecondary">Calcul du résumé…</AppText>
      </Card>
    );
  }
  return (
    <Card tone="muted">
      <View style={styles.revenue} accessible accessibilityLabel={`Chiffre d’affaires brut ${formatMillimes(summary.revenue)}. Ce n’est pas le bénéfice.`}>
        <AppText variant="caption" color="textSecondary">
          Chiffre d’affaires brut — ce n’est pas le bénéfice
        </AppText>
        <AppText variant="heading" color="primary" style={styles.amount}>
          {formatMillimes(summary.revenue)}
        </AppText>
      </View>
      <View style={styles.grid}>
        <Figure label="Ventes terminées" value={String(summary.completed)} />
        <Figure label="Ventes annulées" value={String(summary.cancelled)} note="non comptées" />
        <Figure label="Articles vendus" value={String(summary.items)} />
        <Figure label="Panier moyen" value={formatMillimes(summary.average)} />
      </View>
      {product && summary.product ? (
        <AppText variant="caption" color="textSecondary">
          Dont {product.name} : {summary.product.quantity} vendu{summary.product.quantity > 1 ? 's' : ''},{' '}
          {formatMillimes(summary.product.revenue)} (ventes terminées). Les totaux ci-dessus portent sur les ventes
          entières qui contiennent ce produit.
        </AppText>
      ) : null}
    </Card>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <View style={styles.figure} accessible accessibilityLabel={`${label} : ${value}${note ? `, ${note}` : ''}`}>
      <AppText variant="caption" color="textSecondary">
        {label}
        {note ? ` (${note})` : ''}
      </AppText>
      <AppText variant="subheading" style={styles.amount}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  revenue: { gap: 2 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  figure: { flexBasis: '50%', flexGrow: 1, gap: 2 },
  amount: { fontVariant: ['tabular-nums'] },
});
