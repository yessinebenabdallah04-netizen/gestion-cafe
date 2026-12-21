import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';

import { ClosingDetails } from '@/components/closing/ClosingDetails';
import { ClosingSummaryView } from '@/components/closing/ClosingSummaryView';
import { ConfirmCloseSheet } from '@/components/closing/ConfirmCloseSheet';
import { DayNavigator } from '@/components/closing/DayNavigator';
import { StockAlertCard } from '@/components/stock/StockAlertCard';
import { AppText, Button, Card, EmptyState, ErrorState, LoadingState, Notice, Screen } from '@/components/ui';
import { closeDay, fetchClosingDay, type ClosingDay } from '@/lib/closing/api';
import { useNotificationsOptional } from '@/lib/notifications/NotificationsProvider';
import { isEmptySummary } from '@/lib/closing/closing';
import { CLOSING_MESSAGES, closingErrorKind, closingErrorMessage } from '@/lib/closing/messages';
import { UNSENT_UNKNOWN, unsentSales, unsentSalesWarning } from '@/lib/closing/unsent';
import { useKeyedData } from '@/lib/closing/useKeyedData';
import { isBusinessDate, toBusinessDate, type BusinessDate } from '@/lib/dates';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { useFocusRefresh } from '@/lib/stats/useFocusRefresh';

const loadMessage = (e: unknown) => closingErrorMessage(e, 'load');

/**
 * Daily closing: pick the day (today by default), review the figures computed
 * by the database, confirm. A closed day shows its stored snapshot and PDF.
 */
export default function ClosingScreen() {
  const params = useLocalSearchParams<{ date?: string }>();
  const today = toBusinessDate();
  const initial = params.date && isBusinessDate(params.date) && params.date <= today ? params.date : today;
  const [date, setDate] = useState<BusinessDate>(initial);
  const { data, error, loading, refreshing, reload, refresh, replace } = useKeyedData<ClosingDay>(
    date,
    fetchClosingDay,
    loadMessage,
  );
  useFocusRefresh(refresh);

  // Sales of this day still on this device: once the day is closed, the server refuses them.
  const { localSales, dbError } = useOffline();
  const warning = dbError ? UNSENT_UNKNOWN : unsentSalesWarning(unsentSales(localSales, date));

  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const notifications = useNotificationsOptional();
  const [closeError, setCloseError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'info'; message: string } | null>(null);

  const changeDate = useCallback((d: BusinessDate) => {
    setDate(d);
    setNotice(null);
  }, []);

  async function onConfirm() {
    if (!data || data.status !== 'open') return;
    setBusy(true);
    setCloseError(null);
    try {
      const closing = await closeDay(data.summary);
      notifications?.dayClosed(closing.date); // no closing reminder for a closed day
      replace({ status: 'closed', closing, cafeName: data.cafeName });
      setConfirming(false);
      setNotice({ tone: 'success', message: CLOSING_MESSAGES.closed });
    } catch (e) {
      const kind = closingErrorKind(e);
      if (kind === 'alreadyClosed' || kind === 'changed') {
        // Show the stored closing, or the updated figures to review again.
        setConfirming(false);
        setNotice({ tone: 'info', message: closingErrorMessage(e, 'close') });
        refresh();
      } else {
        setCloseError(closingErrorMessage(e, 'close'));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      <DayNavigator date={date} today={today} onChange={changeDate} />
      {notice ? <Notice tone={notice.tone} message={notice.message} onDismiss={() => setNotice(null)} /> : null}

      {loading ? (
        <LoadingState message="Chargement de la journée…" />
      ) : error || !data ? (
        <ErrorState message={error ?? CLOSING_MESSAGES.load} onRetry={reload} />
      ) : data.status === 'closed' ? (
        <ClosingDetails closing={data.closing} cafeName={data.cafeName} />
      ) : (
        <>
          <Card tone="muted">
            <AppText variant="subheading">Résumé à vérifier</AppText>
            <AppText color="textSecondary">
              Ces chiffres sont calculés par le serveur à partir des ventes validées de la journée (heure de Tunis).
              Vérifiez-les, puis clôturez : ils seront enregistrés définitivement.
            </AppText>
            <Notice tone="danger" message={warning} />
            {warning ? (
              <Button
                label="Voir la synchronisation"
                icon="sync-outline"
                variant="secondary"
                onPress={() => router.push('/synchronisation')}
                fullWidth
              />
            ) : null}
            <Button
              label="Clôturer cette journée"
              icon="lock-closed-outline"
              onPress={() => {
                setCloseError(null);
                setConfirming(true);
              }}
              fullWidth
            />
          </Card>
          {isEmptySummary(data.summary) ? (
            <Card>
              <EmptyState
                icon="receipt-outline"
                title="Aucune vente ce jour"
                message="Vous pouvez tout de même clôturer la journée : le rapport indiquera zéro vente."
              />
            </Card>
          ) : (
            <ClosingSummaryView summary={data.summary} />
          )}
          <ConfirmCloseSheet
            visible={confirming}
            summary={data.summary}
            today={today}
            warning={warning}
            busy={busy}
            error={closeError}
            onClose={() => setConfirming(false)}
            onConfirm={onConfirm}
          />
        </>
      )}

      {/* Today's stock, for tomorrow's orders: information only, not part of the closing. */}
      {date === today ? <StockAlertCard /> : null}

      <Button
        label="Historique des clôtures"
        icon="time-outline"
        variant="secondary"
        onPress={() => router.push('/clotures')}
        fullWidth
      />
    </Screen>
  );
}
