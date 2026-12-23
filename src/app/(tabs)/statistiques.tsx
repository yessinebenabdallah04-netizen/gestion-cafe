import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { PendingSalesNote } from '@/components/offline/SyncStatusBar';
import { BarChart } from '@/components/stats/BarChart';
import { CategoryPerformance } from '@/components/stats/CategoryPerformance';
import { KpiGrid } from '@/components/stats/KpiGrid';
import { PeriodSelector } from '@/components/stats/PeriodSelector';
import { ProfitSection } from '@/components/profit/ProfitSection';
import { ProductPerformance } from '@/components/stats/ProductPerformance';
import { RangeSheet } from '@/components/stats/RangeSheet';
import { AppText, Card, EmptyState, ErrorState, LoadingState, Screen } from '@/components/ui';
import { toBusinessDate } from '@/lib/dates';
import { formatMillimes } from '@/lib/money';
import { useKeyedData } from '@/lib/closing/useKeyedData';
import { fetchProfitReport } from '@/lib/profit/api';
import { profitErrorMessage } from '@/lib/profit/messages';
import { STATS_MESSAGES } from '@/lib/stats/messages';
import {
  comparisonLabel,
  periodContaining,
  previousLabel,
  shiftPeriod,
  type Period,
  type PeriodKind,
} from '@/lib/stats/periods';
import {
  chartGrouping,
  chartPoints,
  computeKpis,
  isEmptyReport,
  type ChartGrouping,
  type ChartPoint,
} from '@/lib/stats/report';
import { useFocusRefresh } from '@/lib/stats/useFocusRefresh';
import { useStatsReport } from '@/lib/stats/useStatsReport';
import { colors, spacing } from '@/theme';

const PER: Record<ChartGrouping, string> = {
  hour: 'par heure',
  day: 'par jour',
  week: 'par semaine',
  month: 'par mois',
};

const revenueOf = (p: ChartPoint) => p.revenue;
const salesOf = (p: ChartPoint) => p.sales;
const formatSales = (n: number) => `${n} vente${n > 1 ? 's' : ''}`;

export default function StatisticsScreen() {
  const today = toBusinessDate();
  const [period, setPeriod] = useState<Period>(() => periodContaining('day', today, today));
  const [rangeOpen, setRangeOpen] = useState(false);
  const { report, error, loading, refreshing, reload, refresh } = useStatsReport(period);
  const profit = useKeyedData(`${period.from}|${period.to}`, fetchProfitReport, profitErrorMessage);
  const refreshProfit = profit.refresh;
  const refreshAll = useCallback(() => {
    refresh();
    refreshProfit();
  }, [refresh, refreshProfit]);
  useFocusRefresh(refreshAll);

  const grouping = chartGrouping(period);
  const points = useMemo(() => (report ? chartPoints(report, grouping) : []), [report, grouping]);
  const kpis = useMemo(() => (report ? computeKpis(report) : null), [report]);

  const onKind = useCallback(
    (kind: PeriodKind) => {
      if (kind === 'custom') setRangeOpen(true);
      else setPeriod(periodContaining(kind, today, today));
    },
    [today],
  );

  return (
    <Screen title="Statistiques" subtitle="Ventes validées uniquement" onRefresh={refreshAll} refreshing={refreshing}>
      <PeriodSelector
        period={period}
        today={today}
        onKind={onKind}
        onShift={(direction) => setPeriod((p) => shiftPeriod(p, direction, today))}
        onPickRange={() => setRangeOpen(true)}
      />

      {loading ? (
        <LoadingState message="Calcul des statistiques…" />
      ) : error || !report || !kpis ? (
        <ErrorState message={error ?? STATS_MESSAGES.unknown} onRetry={reload} />
      ) : (
        <>
          <KpiGrid
            kpis={kpis}
            comparison={comparisonLabel(period)}
            previousLabel={previousLabel(period)}
            revenueLabel="Chiffre d’affaires brut"
          />
          <AppText variant="caption" color="textSecondary">
            {STATS_MESSAGES.grossRevenue}
          </AppText>
          <PendingSalesNote />

          {isEmptyReport(report) ? (
            <Card>
              <EmptyState
                icon="stats-chart-outline"
                title="Aucune vente sur cette période"
                message="Choisissez une autre période ou enregistrez une vente dans l’onglet Vente."
              />
            </Card>
          ) : (
            <>
              <Card>
                <AppText variant="subheading" accessibilityRole="header">
                  Chiffre d’affaires {PER[grouping]}
                </AppText>
                <BarChart
                  points={points}
                  valueOf={revenueOf}
                  formatValue={formatMillimes}
                  color={colors.primary}
                  accessibilityLabel={`Graphique du chiffre d’affaires ${PER[grouping]}`}
                />
              </Card>
              <Card>
                <AppText variant="subheading" accessibilityRole="header">
                  Nombre de ventes {PER[grouping]}
                </AppText>
                <BarChart
                  points={points}
                  valueOf={salesOf}
                  formatValue={formatSales}
                  color={colors.textSecondary}
                  accessibilityLabel={`Graphique du nombre de ventes ${PER[grouping]}`}
                />
              </Card>
            </>
          )}

          <ProductPerformance products={report.products} />
          <CategoryPerformance categories={report.categories} />
          <ProfitSection report={profit.data} error={profit.error} grouping={grouping} onRetry={profit.reload} />
          <View style={styles.bottom} />
        </>
      )}

      <RangeSheet
        visible={rangeOpen}
        initial={period}
        today={today}
        onClose={() => setRangeOpen(false)}
        onApply={(p) => {
          setRangeOpen(false);
          setPeriod(p);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  bottom: { height: spacing.lg },
});
