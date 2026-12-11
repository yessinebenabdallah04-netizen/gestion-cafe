import { EmptyState, Screen } from '@/components/ui';

export default function StatisticsScreen() {
  return (
    <Screen title="Statistiques" subtitle="Jour, semaine, mois">
      <EmptyState
        icon="stats-chart-outline"
        title="Statistiques bientôt disponibles"
        message="Chiffre d'affaires, quantités et pourcentages par produit arrivent en phase 7."
      />
    </Screen>
  );
}
