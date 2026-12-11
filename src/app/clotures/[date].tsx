import { router, useLocalSearchParams } from 'expo-router';

import { ClosingDetails } from '@/components/closing/ClosingDetails';
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen } from '@/components/ui';
import { fetchStoredClosing, type StoredClosing } from '@/lib/closing/api';
import { CLOSING_MESSAGES, closingErrorMessage } from '@/lib/closing/messages';
import { useKeyedData } from '@/lib/closing/useKeyedData';
import { isBusinessDate } from '@/lib/dates';

const loadMessage = (e: unknown) => closingErrorMessage(e, 'load');
const load = (date: string): Promise<StoredClosing> =>
  isBusinessDate(date) ? fetchStoredClosing(date) : Promise.resolve({ closing: null, cafeName: null });

/** One stored closing, read-only, with its PDF report. */
export default function ClosingDetailScreen() {
  const { date = '' } = useLocalSearchParams<{ date?: string }>();
  const { data, error, loading, refreshing, reload, refresh } = useKeyedData<StoredClosing>(date, load, loadMessage);

  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      {loading ? (
        <LoadingState message="Chargement de la clôture…" />
      ) : error || !data ? (
        <ErrorState message={error ?? CLOSING_MESSAGES.load} onRetry={reload} />
      ) : data.closing ? (
        <ClosingDetails closing={data.closing} cafeName={data.cafeName} />
      ) : (
        <Card>
          <EmptyState
            icon="lock-open-outline"
            title="Journée non clôturée"
            message="Aucune clôture n’est enregistrée pour cette date."
          />
          <Button label="Retour à l’historique" variant="secondary" onPress={() => router.back()} fullWidth />
        </Card>
      )}
    </Screen>
  );
}
