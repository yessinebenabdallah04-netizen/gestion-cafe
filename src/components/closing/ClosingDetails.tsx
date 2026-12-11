import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, Card, Notice } from '@/components/ui';
import { type Closing } from '@/lib/closing/closing';
import { CLOSING_MESSAGES } from '@/lib/closing/messages';
import { formatStamp } from '@/lib/closing/pdf';
import { shareClosingPdf, ShareUnavailableError } from '@/lib/closing/share';
import { colors, spacing } from '@/theme';

import { ClosingSummaryView } from './ClosingSummaryView';

/** A stored closing: status, integrity check, PDF report and all its figures. */
export function ClosingDetails({ closing, cafeName }: { closing: Closing; cafeName: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onShare() {
    setBusy(true);
    setError(null);
    try {
      await shareClosingPdf(closing, cafeName);
    } catch (e) {
      setError(e instanceof ShareUnavailableError ? e.message : CLOSING_MESSAGES.pdf);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card tone="muted">
        <View style={styles.status}>
          <Ionicons
            name={closing.intact ? 'lock-closed' : 'warning'}
            size={22}
            color={closing.intact ? colors.primary : colors.danger}
          />
          <View style={styles.statusText}>
            <AppText variant="subheading" color={closing.intact ? 'primary' : 'danger'}>
              {closing.intact ? 'Journée clôturée' : 'Clôture modifiée'}
            </AppText>
            <AppText variant="caption" color="textSecondary">
              Clôturée le {formatStamp(new Date(closing.closedAt))}
              {closing.intact ? ' · figée, contrôle d’intégrité réussi' : ''}
            </AppText>
          </View>
        </View>
        {closing.intact ? null : <Notice tone="danger" message={CLOSING_MESSAGES.tampered} />}
        <Button
          label="Partager le rapport PDF"
          icon="document-text-outline"
          onPress={onShare}
          loading={busy}
          disabled={busy}
          fullWidth
        />
        <Notice tone="danger" message={error} onDismiss={() => setError(null)} />
      </Card>
      <ClosingSummaryView summary={closing.summary} />
    </>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  statusText: { flex: 1, gap: 2 },
});
