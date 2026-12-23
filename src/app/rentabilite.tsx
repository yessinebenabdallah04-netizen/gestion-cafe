import { useCallback, useState } from 'react';

import { PendingSalesNote } from '@/components/offline/SyncStatusBar';
import { CostShares } from '@/components/profit/CostShares';
import { ProfitHero } from '@/components/profit/ProfitHero';
import { ProfitRowList } from '@/components/profit/ProfitRowList';
import { PeriodSelector } from '@/components/stats/PeriodSelector';
import { RangeSheet } from '@/components/stats/RangeSheet';
import { Card, DetailRow, ErrorState, LoadingState, Notice, Screen, Section } from '@/components/ui';
import { useKeyedData } from '@/lib/closing/useKeyedData';
import { toBusinessDate } from '@/lib/dates';
import { formatMillimes } from '@/lib/money';
import { fetchProfitReport } from '@/lib/profit/api';
import { PROFIT_MESSAGES, profitErrorMessage } from '@/lib/profit/messages';
import { costText, formatMargin, missingCostText, profitOf, soldCostText, soldMissingText, withMissing, type CostFigure } from '@/lib/profit/report';
import { periodContaining, shiftPeriod, type Period, type PeriodKind } from '@/lib/stats/periods';
import { formatShare } from '@/lib/stats/report';
import { useFocusRefresh } from '@/lib/stats/useFocusRefresh';

const figureText = (figure: CostFigure, one: string, many: string) => withMissing(costText(figure), missingCostText(figure.unknownCount, one, many));

/** Profitability: sales, costs, gross profit, by product and category. Net profit is never guessed. */
export default function ProfitabilityScreen() {
  const today = toBusinessDate();
  const [period, setPeriod] = useState<Period>(() => periodContaining('month', today, today));
  const [rangeOpen, setRangeOpen] = useState(false);
  const { data: report, error, loading, refreshing, reload, refresh } = useKeyedData(`${period.from}|${period.to}`, fetchProfitReport, profitErrorMessage);
  useFocusRefresh(refresh);
  const onKind = useCallback(
    (kind: PeriodKind) => {
      if (kind === 'custom') setRangeOpen(true);
      else setPeriod(periodContaining(kind, today, today));
    },
    [today],
  );
  const sold = report ? withMissing(soldCostText(report.totals), soldMissingText(report.totals)) : '';
  const p = report ? profitOf(report.totals) : null;

  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      <PeriodSelector
        period={period}
        today={today}
        onKind={onKind}
        onShift={(direction) => setPeriod((current) => shiftPeriod(current, direction, today))}
        onPickRange={() => setRangeOpen(true)}
      />
      {loading ? (
        <LoadingState message="Calcul de la rentabilité…" />
      ) : error || !report || !p ? (
        <ErrorState message={error ?? ''} onRetry={reload} />
      ) : (
        <>
          <ProfitHero totals={report.totals} />
          <PendingSalesNote />

          <Section title="Ventes" note="Toutes les ventes validées, coût connu ou non.">
            <Card>
              <DetailRow label="Chiffre d’affaires total" value={formatMillimes(report.totals.revenue)} strong />
              <DetailRow label="Nombre de ventes" value={String(report.totals.sales)} />
              <DetailRow label="Quantités vendues" value={String(report.totals.quantity)} />
            </Card>
          </Section>

          <Section title="Coûts" note="Un achat devient un coût seulement quand le produit est vendu ou perdu : achats et coût des ventes ne s’additionnent pas.">
            <Card>
              <DetailRow label="Coût des marchandises vendues" value={sold} strong longValue />
              <DetailRow label="Ventes sans coût connu" value={formatMillimes(p.unknownRevenue)} color={p.unknownRevenue > 0 ? 'danger' : undefined} />
              <DetailRow label="Achats de la période" value={figureText(report.purchases, 'achat', 'achats')} longValue />
              <DetailRow label="Pertes" value={figureText(report.losses, 'perte', 'pertes')} longValue />
              <DetailRow label="Écarts d’inventaire (manquants)" value={figureText(report.missing, 'écart', 'écarts')} longValue />
              <DetailRow label="Autres sorties" value={figureText(report.exits, 'sortie', 'sorties')} longValue />
            </Card>
          </Section>

          <Section title="Bénéfice brut">
            <Card>
              <DetailRow
                label={p.reliability === 'partial' ? 'Bénéfice calculable (partiel)' : 'Bénéfice calculable'}
                value={p.profit === null ? (p.reliability === 'none' ? formatMillimes(0) : 'Non calculable') : formatMillimes(p.profit)}
                strong
                color={p.profit !== null && p.profit < 0 ? 'danger' : undefined}
              />
              <DetailRow label="Marge calculable" value={formatMargin(p.marginBp)} />
              {p.reliability !== 'none' ? (
                <>
                  <DetailRow label="Part des ventes à coût connu" value={formatShare(p.coveredBp)} />
                  <DetailRow label="Part des ventes à coût inconnu" value={formatShare(10_000 - p.coveredBp)} color={p.coveredBp < 10_000 ? 'danger' : undefined} />
                </>
              ) : null}
            </Card>
          </Section>

          <Section title="Rentabilité par produit">
            <ProfitRowList rows={report.products} showCategory />
          </Section>
          <Section title="Rentabilité par catégorie">
            <ProfitRowList rows={report.categories} showCategory={false} />
          </Section>

          <Section title="Répartition des coûts connus">
            <Card>
              <CostShares report={report} />
            </Card>
          </Section>

          <Section title="Dépenses et charges" note="Le bénéfice brut ne tient compte que du coût des marchandises. Le bénéfice net demande aussi les pertes et les charges.">
            <Card>
              <DetailRow label="Coût des marchandises vendues" value={sold} longValue />
              <DetailRow label="Pertes de stock" value={figureText(report.losses, 'perte', 'pertes')} longValue />
              <DetailRow label="Dépenses opérationnelles" value="Non saisies" />
              <DetailRow label="Loyer" value="Non saisi" />
              <DetailRow label="Autres charges" value="Non saisies" />
              <DetailRow label="Bénéfice net" value="Non disponible" strong />
            </Card>
            <Notice tone="info" message={PROFIT_MESSAGES.net} />
          </Section>
        </>
      )}
      <RangeSheet
        visible={rangeOpen}
        initial={period}
        today={today}
        onClose={() => setRangeOpen(false)}
        onApply={(next) => {
          setRangeOpen(false);
          setPeriod(next);
        }}
      />
    </Screen>
  );
}
