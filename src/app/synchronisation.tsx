import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { LocalSaleList } from '@/components/offline/LocalSaleList';
import { LocalSaleSheet } from '@/components/offline/LocalSaleSheet';
import { AppText, Button, Card, EmptyState, Notice, Screen } from '@/components/ui';
import { formatDateTimeFr } from '@/lib/dates';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { clockWarning, SYNC_STATE_LABELS } from '@/lib/offline/status';
import type { LocalSale } from '@/lib/offline/store';
import { colors, spacing } from '@/theme';

export default function SynchronisationScreen() {
  const offline = useOffline();
  const [selected, setSelected] = useState<LocalSale | null>(null);

  const rejected = offline.localSales.filter((s) => s.status === 'rejected');
  const pending = offline.localSales.filter((s) => s.status === 'pending' || s.status === 'syncing');
  const synced = offline.localSales.filter((s) => s.status === 'synced');
  const danger = offline.state === 'attention' || offline.state === 'error';
  const clock = clockWarning(offline.clockOffsetMs);

  return (
    <Screen title="Synchronisation" subtitle="Ventes enregistrées sur cet appareil">
      <Card tone="muted">
        <Row label="Connexion" value={offline.online ? 'En ligne' : 'Hors ligne'} />
        <Row label="État" value={SYNC_STATE_LABELS[offline.state]} danger={danger} />
        <Row label="En attente" value={String(offline.summary.pending)} />
        <Row label="Action requise" value={String(offline.summary.rejected)} danger={offline.summary.rejected > 0} />
        <Row label="Synchronisées (24 h)" value={String(offline.summary.syncedRecently)} />
        <Row
          label="Dernière synchronisation réussie"
          value={offline.lastSyncAt ? formatDateTimeFr(new Date(offline.lastSyncAt)) : 'Jamais sur cet appareil'}
        />
      </Card>

      <Notice tone="danger" message={offline.dbError} />
      <Notice
        tone={offline.lastFailure?.kind === 'auth' ? 'danger' : 'info'}
        message={offline.summary.pending > 0 ? (offline.lastFailure?.message ?? null) : null}
      />
      <Notice tone="info" message={clock} />
      {!offline.online && offline.summary.pending > 0 ? (
        <Notice tone="info" message="Hors ligne : l’envoi reprendra automatiquement dès le retour de la connexion." />
      ) : null}

      <Button
        label={offline.syncing ? 'Synchronisation en cours…' : 'Synchroniser maintenant'}
        icon="sync"
        onPress={() => void offline.syncNow()}
        loading={offline.syncing}
        disabled={!offline.ready || offline.syncing}
        fullWidth
      />
      <AppText variant="caption" color="textSecondary">
        Chaque vente est d’abord enregistrée sur cet appareil, puis envoyée au serveur avec le même identifiant : un
        nouvel essai ne peut jamais la créer deux fois. Les ventes en attente ne sont pas comptées dans le chiffre
        d’affaires tant que le serveur ne les a pas confirmées.
      </AppText>

      {rejected.length > 0 ? (
        <Section title="Action requise" note="Refusées par le serveur (journée clôturée, données invalides…). Elles restent ici, telles qu’elles ont été enregistrées, et ne sont pas comptées.">
          <LocalSaleList sales={rejected} onOpen={setSelected} />
        </Section>
      ) : null}
      {pending.length > 0 ? (
        <Section title="En attente de synchronisation">
          <LocalSaleList sales={pending} onOpen={setSelected} />
        </Section>
      ) : null}
      {synced.length > 0 ? (
        <Section title="Synchronisées récemment">
          <LocalSaleList sales={synced} onOpen={setSelected} />
        </Section>
      ) : null}
      {offline.localSales.length === 0 && offline.ready ? (
        <EmptyState
          icon="cloud-done-outline"
          title="Rien à synchroniser"
          message="Les ventes faites sur cet appareil apparaîtront ici jusqu’à leur confirmation par le serveur."
        />
      ) : null}

      {selected ? (
        <LocalSaleSheet
          key={selected.id}
          sale={offline.localSales.find((s) => s.id === selected.id) ?? selected}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </Screen>
  );
}

function Row({ label, value, danger = false }: { label: string; value: string; danger?: boolean }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={`${label} : ${value}`}>
      <AppText color="textSecondary" style={styles.flex}>
        {label}
      </AppText>
      <AppText variant="subheading" style={danger ? { color: colors.danger } : undefined}>
        {value}
      </AppText>
    </View>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText variant="subheading" accessibilityRole="header">
        {title}
      </AppText>
      {note ? (
        <AppText variant="caption" color="textSecondary">
          {note}
        </AppText>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  flex: { flex: 1 },
  section: { gap: spacing.sm },
});
