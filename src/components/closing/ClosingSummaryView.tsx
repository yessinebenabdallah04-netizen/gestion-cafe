import { StyleSheet, View } from 'react-native';

import { ShareRow } from '@/components/stats/ShareRow';
import { AppText, Card, StatCard } from '@/components/ui';
import { soldCategories, soldProducts, topProducts, type ClosingSummary } from '@/lib/closing/closing';
import { formatMillimes } from '@/lib/money';
import { STATS_MESSAGES } from '@/lib/stats/messages';
import { colors, spacing } from '@/theme';

function plural(n: number, one: string, many: string): string {
  return `${n} ${n > 1 ? many : one}`;
}

/** The figures of one business day: totals, best sellers, products and categories. */
export function ClosingSummaryView({ summary }: { summary: ClosingSummary }) {
  const t = summary.totals;
  const top = topProducts(summary, 3);
  const products = soldProducts(summary);
  const unsold = summary.products.filter((p) => p.active && p.quantity === 0);
  const categories = soldCategories(summary);

  return (
    <>
      <View style={styles.grid}>
        <StatCard label="Chiffre d’affaires brut" value={formatMillimes(t.revenue)} icon="cash-outline" highlight />
      </View>
      <View style={styles.grid}>
        <StatCard label="Ventes validées" value={String(t.sales)} icon="receipt-outline" />
        <StatCard label="Panier moyen" value={formatMillimes(summary.average)} icon="calculator-outline" />
        <StatCard label="Articles vendus" value={String(t.items)} icon="cafe-outline" />
        <StatCard
          label="Ventes annulées"
          value={String(t.cancelled)}
          icon="close-circle-outline"
          footer={
            <AppText variant="caption" color="textSecondary">
              Non comptées
            </AppText>
          }
        />
      </View>
      <AppText variant="caption" color="textSecondary">
        {STATS_MESSAGES.grossRevenue}
      </AppText>

      <Card>
        <AppText variant="subheading" accessibilityRole="header">
          Meilleures ventes (par quantité)
        </AppText>
        {top.length === 0 ? (
          <AppText color="textSecondary">Aucune vente validée ce jour.</AppText>
        ) : (
          top.map((p, i) => (
            <AppText key={p.id}>
              {i + 1}. <AppText variant="subheading">{p.name}</AppText> : {plural(p.quantity, 'vendu', 'vendus')},{' '}
              {formatMillimes(p.revenue)}
            </AppText>
          ))
        )}
      </Card>

      <Card>
        <AppText variant="subheading" accessibilityRole="header">
          Chiffre d’affaires par produit
        </AppText>
        {products.length === 0 ? (
          <AppText color="textSecondary">Aucun produit vendu.</AppText>
        ) : (
          products.map((p, i) => (
            <View key={p.id} style={i > 0 ? styles.separator : undefined}>
              <ShareRow
                name={p.name}
                detail={`${p.category} · ${plural(p.quantity, 'vendu', 'vendus')}${p.active ? '' : ' · inactif'}`}
                revenue={p.revenue}
                shareBp={p.shareBp}
              />
            </View>
          ))
        )}
        {unsold.length > 0 ? (
          <AppText variant="caption" color="textSecondary">
            {plural(unsold.length, 'produit actif', 'produits actifs')} sans vente :{' '}
            {unsold.map((p) => p.name).join(', ')}.
          </AppText>
        ) : null}
      </Card>

      <Card>
        <AppText variant="subheading" accessibilityRole="header">
          Chiffre d’affaires par catégorie
        </AppText>
        {categories.length === 0 ? (
          <AppText color="textSecondary">Aucune catégorie vendue.</AppText>
        ) : (
          categories.map((c, i) => (
            <View key={c.id} style={i > 0 ? styles.separator : undefined}>
              <ShareRow
                name={c.name}
                detail={plural(c.quantity, 'article vendu', 'articles vendus')}
                revenue={c.revenue}
                shareBp={c.shareBp}
              />
            </View>
          ))
        )}
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  separator: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
});
