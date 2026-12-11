import { EmptyState, Screen } from '@/components/ui';

export default function HistoryScreen() {
  return (
    <Screen title="Historique" subtitle="Toutes les ventes">
      <EmptyState
        icon="time-outline"
        title="Aucune vente enregistrée"
        message="L'historique des ventes arrive en phase 8."
      />
    </Screen>
  );
}
