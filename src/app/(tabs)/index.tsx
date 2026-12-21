import { router } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { PendingSalesNote, SyncStatusBar } from '@/components/offline/SyncStatusBar';
import { StockAlertCard } from '@/components/stock/StockAlertCard';
import { BarChart } from '@/components/stats/BarChart';
import { KpiGrid } from '@/components/stats/KpiGrid';
import { ShareRow } from '@/components/stats/ShareRow';
import { AppText, Button, Card, EmptyState, ErrorState, LoadingState, Screen } from '@/components/ui';
import { formatBusinessDateFr, toBusinessDate } from '@/lib/dates';
import { formatMillimes } from '@/lib/money';
import { STATS_MESSAGES } from '@/lib/stats/messages';
import { periodContaining } from '@/lib/stats/periods';
import { bestSellers, chartPoints, computeKpis, isEmptyReport, type ChartPoint } from '@/lib/stats/report';
import { useFocusRefresh } from '@/lib/stats/useFocusRefresh';
import { useStatsReport } from '@/lib/stats/useStatsReport';
import { colors } from '@/theme';

const revenueOf = (p: ChartPoint) => p.revenue;

function capitalizeFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Today at a glance, compared with yesterday. One request (stats_report for today). */
export default function HomeScreen() {
  const today = toBusinessDate();
  // A new period (and request) when the business day changes, e.g. after midnight in Tunis.
  const period = useMemo(() => periodContaining('day', today, today), [today]);
  const { report, error, loading, refreshing, reload, refresh } = useStatsReport(period);
  useFocusRefresh(refresh);

  const kpis = useMemo(() => (report ? computeKpis(report) : null), [report]);
  const top = useMemo(() => (report ? bestSellers(report.products, 3) : []), [report]);
  const hours = useMemo(() => (report ? chartPoints(report, 'hour') : []), [report]);

  return (
    <Screen
      title="CaféManager"
      subtitle={capitalizeFirst(formatBusinessDateFr(today))}
      onRefresh={refresh}
      refreshing={refreshing}>
      <SyncStatusBar onlyWhenNeeded />
      <StockAlertCard />
      {loading ? (
        <LoadingState message="Chargement du tableau de bord…" />
      ) : error || !report || !kpis ? (
        <ErrorState message={error ?? STATS_MESSAGES.unknown} onRetry={reload} />
      ) : (
        <>
          <KpiGrid
            kpis={kpis}
            comparison="vs hier"
            previousLabel="Hier"
            revenueLabel="Chiffre d’affaires brut du jour"
          />
          <AppText variant="caption" color="textSecondary">
            {STATS_MESSAGES.grossRevenue}
          </AppText>
          <PendingSalesNote />

          {isEmptyReport(report) ? (
            <Card>
              <EmptyState
                icon="cafe-outline"
                title="Aucune vente aujourd’hui"
                message="Les ventes enregistrées dans l’onglet Vente apparaîtront ici."
              />
              <Button label="Nouvelle vente" icon="cart-outline" onPress={() => router.push('/vente')} fullWidth />
            </Card>
          ) : (
            <>
              <Card>
                <AppText variant="subheading" accessibilityRole="header">
                  Meilleures ventes du jour
                </AppText>
                {top.length === 0 ? (
                  <AppText color="textSecondary">Aucun produit vendu aujourd’hui.</AppText>
                ) : (
                  top.map((p, i) => (
                    <View key={p.id} style={i > 0 ? styles.separator : undefined}>
                      <ShareRow
                        rank={i + 1}
                        name={p.name}
                        detail={`${p.category} · ${p.quantity} vendu${p.quantity > 1 ? 's' : ''}`}
                        revenue={p.revenue}
                        shareBp={p.shareBp}
                      />
                    </View>
                  ))
                )}
              </Card>
              <Card>
                <AppText variant="subheading" accessibilityRole="header">
                  Chiffre d’affaires par heure
                </AppText>
                <BarChart
                  points={hours}
                  valueOf={revenueOf}
                  formatValue={formatMillimes}
                  color={colors.primary}
                  accessibilityLabel="Graphique du chiffre d’affaires de la journée, heure par heure"
                />
              </Card>
            </>
          )}
          <Button
            label="Voir toutes les statistiques"
            icon="stats-chart-outline"
            variant="secondary"
            onPress={() => router.push('/statistiques')}
            fullWidth
          />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  separator: { borderTopWidth: 1, borderColor: colors.border },
});
