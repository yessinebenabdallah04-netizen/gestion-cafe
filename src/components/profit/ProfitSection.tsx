import { router } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { BarChart } from '@/components/stats/BarChart';
import { AppText, Button, Card, LoadingState, Notice, StatCard } from '@/components/ui';
import { formatKnownCost, formatMillimes } from '@/lib/money';
import { costText, formatMargin, monthPoints, profitOf, profitPoints, soldCostText, sortByProfit, type CostFigure, type ProfitPoint, type ProfitReport } from '@/lib/profit/report';
import type { ChartGrouping } from '@/lib/stats/report';
import { colors, spacing } from '@/theme';

import { CostShares } from './CostShares';

const PER: Record<ChartGrouping, string> = { hour: 'du jour', day: 'par jour', week: 'par semaine', month: 'par mois' };
const TOP = 5;

const revenueOf = (p: ProfitPoint) => p.revenue;
const profitValue = (p: ProfitPoint) => p.knownRevenue - p.cost;
const stockOf = (p: ProfitPoint) => p.stockValue;
// The bar of an unknown amount is empty: its text says why, instead of zero.
const profitText = (p: ProfitPoint) => (profitOf(p).reliability === 'unknown' ? 'Non calculable' : formatMillimes(profitValue(p)));
const stockText = (p: ProfitPoint) => formatKnownCost(p.stockValue, p.stockUnknown > 0);

const missing = (f: CostFigure, one: string, many: string) =>
  f.unknownCount > 0 ? `Incomplet : ${f.unknownCount} ${f.unknownCount > 1 ? many : one} sans coût connu` : null;

/** Costs, profit and stock value under the sales statistics. Sales figures stay readable if this part cannot load. */
export function ProfitSection({
  report,
  error,
  grouping,
  onRetry,
}: {
  report: ProfitReport | null;
  error: string | null;
  grouping: ChartGrouping;
  onRetry: () => void;
}) {
  const points = useMemo(() => (report ? profitPoints(report, grouping) : []), [report, grouping]);
  const months = useMemo(() => (report ? monthPoints(report) : []), [report]);
  if (error) {
    return (
      <Card>
        <AppText variant="subheading">Coûts et bénéfice</AppText>
        <Notice tone="info" message={error} />
        <Button label="Réessayer" variant="ghost" icon="refresh" onPress={onRetry} />
      </Card>
    );
  }
  if (!report) return <LoadingState message="Calcul des coûts et du bénéfice…" />;

  const { totals } = report;
  const p = profitOf(totals);
  const last = report.days[report.days.length - 1];
  const incomplete = p.reliability === 'partial' || p.reliability === 'unknown';
  const best = sortByProfit(report.products)
    .filter((row) => (profitOf(row).profit ?? 0) > 0)
    .slice(0, TOP);

  return (
    <>
      <AppText variant="heading" accessibilityRole="header">
        Coûts, bénéfice et stock
      </AppText>
      <View style={styles.grid}>
        <StatCard label="Coût des ventes" value={soldCostText(totals)} icon="pricetag-outline" footer={<Foot text={incomplete ? 'Ventes sans coût connu non comprises' : null} />} />
        <StatCard
          label={p.reliability === 'partial' ? 'Bénéfice brut partiel' : 'Bénéfice brut'}
          value={p.profit === null ? (p.reliability === 'none' ? formatMillimes(0) : 'Non calculable') : formatMillimes(p.profit)}
          icon="trending-up-outline"
          footer={<Foot text={incomplete ? `${formatMillimes(p.unknownRevenue)} de ventes sans coût connu` : null} />}
        />
        <StatCard label="Marge brute" value={formatMargin(p.marginBp)} icon="pie-chart-outline" footer={<Foot text={p.reliability === 'partial' ? 'Sur les ventes à coût connu' : null} />} />
        <StatCard
          label="Valeur du stock"
          value={formatKnownCost(last?.stockValue ?? 0, (last?.stockUnknown ?? 0) > 0)}
          icon="cube-outline"
          footer={<Foot text={last && last.stockUnknown > 0 ? `Incomplet : ${last.stockUnknown} produit${last.stockUnknown > 1 ? 's' : ''} sans coût connu` : 'À la fin de la période'} />}
        />
        <StatCard label="Achats" value={costText(report.purchases)} icon="basket-outline" footer={<Foot text={missing(report.purchases, 'achat', 'achats')} />} />
        <StatCard label="Pertes" value={costText(report.losses)} icon="trash-outline" footer={<Foot text={missing(report.losses, 'perte', 'pertes')} />} />
      </View>
      <Button label="Voir la rentabilité détaillée" icon="trending-up-outline" variant="secondary" onPress={() => router.push('/rentabilite')} fullWidth />

      <Card>
        <Title>Chiffre d’affaires des 12 derniers mois</Title>
        <BarChart points={months} valueOf={revenueOf} formatValue={formatMillimes} color={colors.primary} accessibilityLabel="Graphique du chiffre d’affaires par mois" />
      </Card>
      <Card>
        <Title>Bénéfice brut calculable {PER[grouping === 'hour' ? 'day' : grouping]}</Title>
        {p.profit === null ? (
          <AppText color="textSecondary">Aucune vente avec un coût connu sur cette période.</AppText>
        ) : (
          <>
            {incomplete ? (
              <AppText variant="caption" color="textSecondary">
                Uniquement les ventes dont le coût est connu.
              </AppText>
            ) : null}
            <BarChart points={points} valueOf={profitValue} formatValue={formatMillimes} textOf={profitText} color={colors.brand} accessibilityLabel="Graphique du bénéfice brut calculable" />
          </>
        )}
      </Card>
      <Card>
        <Title>Produits les plus rentables</Title>
        {best.length === 0 ? (
          <AppText color="textSecondary">Aucun produit avec un coût connu et un bénéfice sur cette période.</AppText>
        ) : (
          best.map((row, i) => {
            const own = profitOf(row);
            return (
              <View key={row.id} style={[styles.line, i > 0 && styles.border]} accessible>
                <View style={styles.flex}>
                  <AppText variant="subheading">
                    {i + 1}. {row.name}
                  </AppText>
                  <AppText variant="caption" color="textSecondary">
                    Marge {formatMargin(own.marginBp)}
                    {own.reliability === 'partial' ? ' · calcul partiel' : ''}
                  </AppText>
                </View>
                <AppText variant="subheading" color="primary" style={styles.amount}>
                  {formatMillimes(own.profit ?? 0)}
                </AppText>
              </View>
            );
          })
        )}
      </Card>
      <Card>
        <Title>Répartition des coûts connus</Title>
        <CostShares report={report} />
      </Card>
      <Card>
        <Title>Valeur du stock {PER[grouping === 'hour' ? 'day' : grouping]}</Title>
        <AppText variant="caption" color="textSecondary">
          Coût d’achat connu de ce qui restait en stock à la fin de chaque période.
        </AppText>
        {points.some((point) => point.stockUnknown > 0) && points.every((point) => point.stockValue === 0) ? (
          <AppText color="textSecondary">Aucun coût d’achat connu pour le stock de cette période.</AppText>
        ) : (
          <BarChart points={points} valueOf={stockOf} formatValue={formatMillimes} textOf={stockText} color={colors.brand} accessibilityLabel="Graphique de la valeur du stock" />
        )}
      </Card>
    </>
  );
}

function Title({ children }: { children: React.ReactNode }) {
  return (
    <AppText variant="subheading" accessibilityRole="header">
      {children}
    </AppText>
  );
}

function Foot({ text }: { text: string | null }) {
  return text ? (
    <AppText variant="caption" color="textSecondary">
      {text}
    </AppText>
  ) : null;
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
  border: { borderTopWidth: 1, borderTopColor: colors.border },
  flex: { flex: 1 },
  amount: { fontVariant: ['tabular-nums'] },
});
