import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, Card, FormSheet, Notice } from '@/components/ui';
import { formatMillimes } from '@/lib/money';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { stopTracking } from '@/lib/stock/api';
import { MOVEMENT_LABELS, stockErrorMessage } from '@/lib/stock/messages';
import { formatQuantity, stockValue } from '@/lib/stock/quantity';
import type { ManualMovementType } from '@/lib/stock/validation';
import { spacing } from '@/theme';

import { MovementForm } from './MovementForm';
import { StockBadge } from './StockBadge';
import { StockSettingsForm } from './StockSettingsForm';

type Mode = 'view' | 'settings' | 'stop' | ManualMovementType;

/** Everything about one product's stock: quantity, movements, settings, tracking on / off. */
export function StockSheet({ product, onClose }: { product: { id: string; name: string }; onClose: () => void }) {
  const offline = useOffline();
  const item = offline.stock.items.find((i) => i.productId === product.id) ?? null;
  const [mode, setMode] = useState<Mode>('view');
  const [message, setMessage] = useState<{ tone: 'success' | 'info' | 'danger'; text: string } | null>(null);
  const [stopping, setStopping] = useState(false);

  // Settings are decided on the server, from its latest quantity: online, once this product's operations are sent.
  const waiting =
    offline.localMovements.some((m) => m.productId === product.id && (m.status === 'pending' || m.status === 'syncing')) ||
    offline.localSales.some(
      (s) => (s.status === 'pending' || s.status === 'syncing') && s.items.some((i) => i.productId === product.id),
    );
  const settingsBlocked = !offline.online
    ? 'Hors ligne : l’activation et les réglages du stock demandent une connexion. Les entrées, sorties et corrections restent possibles.'
    : waiting
      ? 'Des opérations de ce produit attendent leur synchronisation : les réglages seront accessibles ensuite.'
      : null;
  const tracked = item?.tracking ? item : null;

  function open(next: Mode) {
    setMessage(null);
    setMode(next);
  }

  async function stop() {
    setStopping(true);
    try {
      await stopTracking(randomUUID(), product.id);
      await offline.refreshStock();
      setMessage({ tone: 'success', text: 'Suivi du stock désactivé. L’historique est conservé.' });
      setMode('view');
    } catch (error) {
      setMessage({ tone: 'danger', text: stockErrorMessage(error) });
    } finally {
      setStopping(false);
    }
  }

  const title = mode === 'view' || mode === 'stop' ? product.name : `${mode === 'settings' ? 'Réglages du stock' : MOVEMENT_LABELS[mode]} · ${product.name}`;

  return (
    <FormSheet visible title={title} onClose={onClose}>
      {mode === 'settings' ? (
        <StockSettingsForm
          productId={product.id}
          item={item}
          onCancel={() => open('view')}
          onSaved={async () => {
            await offline.refreshStock();
            setMode('view');
            setMessage({ tone: 'success', text: tracked ? 'Réglages enregistrés.' : 'Suivi du stock activé.' });
          }}
        />
      ) : tracked && (mode === 'entry' || mode === 'exit' || mode === 'correction') ? (
        <MovementForm
          type={mode}
          item={tracked}
          onCancel={() => open('view')}
          onSubmit={async (values) => {
            const result = await offline.recordMovement(tracked, values);
            if (result.ok) {
              setMode('view');
              setMessage(
                result.state === 'synced'
                  ? { tone: 'success', text: `${MOVEMENT_LABELS[values.type]} enregistrée.` }
                  : result.state === 'rejected'
                    ? { tone: 'danger', text: result.movement.lastErrorMessage ?? 'Mouvement refusé par le serveur.' }
                    : { tone: 'info', text: `${MOVEMENT_LABELS[values.type]} enregistrée sur cet appareil — En attente de synchronisation.` },
              );
            }
            return result;
          }}
        />
      ) : (
        <>
          <Notice tone={message?.tone ?? 'info'} message={message?.text ?? null} onDismiss={() => setMessage(null)} />
          {tracked ? (
            <>
              <Card tone="muted">
                <AppText variant="caption" color="textSecondary">
                  Stock disponible
                </AppText>
                <AppText variant="amount">{formatQuantity(tracked.quantityMilli, tracked.unit)}</AppText>
                <StockBadge item={tracked} />
                {tracked.quantityMilli !== tracked.serverMilli ? (
                  <AppText variant="caption" color="textSecondary">
                    Opérations en attente comprises (serveur : {formatQuantity(tracked.serverMilli, tracked.unit)}).
                  </AppText>
                ) : null}
              </Card>
              <View>
                <Row label="Stock minimum" value={formatQuantity(tracked.minMilli, tracked.unit)} />
                <Row label="Déduit par vente" value={formatQuantity(tracked.perSaleMilli, tracked.unit)} />
                <Row
                  label="Prix d’achat"
                  value={tracked.purchasePriceMillimes === null ? 'Non renseigné' : formatMillimes(tracked.purchasePriceMillimes)}
                />
                {tracked.purchasePriceMillimes !== null ? (
                  <Row label="Valeur estimée" value={formatMillimes(stockValue(tracked.quantityMilli, tracked.purchasePriceMillimes))} />
                ) : null}
              </View>
              <Button label="Entrée de stock" icon="add-circle-outline" onPress={() => open('entry')} fullWidth />
              <Button label="Sortie de stock" icon="remove-circle-outline" variant="secondary" onPress={() => open('exit')} disabled={tracked.quantityMilli === 0} fullWidth />
              <Button label="Corriger après comptage" icon="clipboard-outline" variant="secondary" onPress={() => open('correction')} fullWidth />
            </>
          ) : (
            <AppText color="textSecondary">
              {item
                ? 'Le suivi du stock est désactivé : les ventes de ce produit ne modifient plus son stock. L’historique est conservé.'
                : 'Le stock de ce produit n’est pas suivi : il se vend sans limite. Activez le suivi pour déduire chaque vente et être alerté avant la rupture.'}
            </AppText>
          )}
          {item ? (
            <Button
              label="Historique des mouvements"
              icon="list-outline"
              variant="ghost"
              onPress={() => {
                onClose();
                router.push({ pathname: '/mouvements', params: { produit: product.id } });
              }}
              fullWidth
            />
          ) : null}

          <Notice tone="info" message={settingsBlocked} />
          {mode === 'stop' ? (
            <View style={styles.block}>
              <AppText>
                Désactiver le suivi ? Les ventes ne seront plus limitées par le stock. Pour le reprendre, il faudra recompter.
              </AppText>
              <Button label="Désactiver le suivi" variant="danger" icon="pause-circle-outline" onPress={stop} loading={stopping} fullWidth />
              <Button label="Garder le suivi" variant="ghost" onPress={() => open('view')} disabled={stopping} fullWidth />
            </View>
          ) : (
            <>
              <Button
                label={tracked ? 'Modifier les réglages' : 'Activer le suivi du stock'}
                icon={tracked ? 'options-outline' : 'cube-outline'}
                variant={tracked ? 'ghost' : 'primary'}
                onPress={() => open('settings')}
                disabled={settingsBlocked !== null}
                fullWidth
              />
              {tracked ? (
                <Button
                  label="Désactiver le suivi du stock"
                  icon="pause-circle-outline"
                  variant="ghost"
                  onPress={() => open('stop')}
                  disabled={settingsBlocked !== null}
                  fullWidth
                />
              ) : null}
            </>
          )}
        </>
      )}
    </FormSheet>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={`${label} : ${value}`}>
      <AppText color="textSecondary" style={styles.flex}>
        {label}
      </AppText>
      <AppText variant="subheading">{value}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xs },
  block: { gap: spacing.sm },
});
