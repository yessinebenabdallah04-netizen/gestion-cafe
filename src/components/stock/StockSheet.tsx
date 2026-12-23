import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, Card, DetailRow, FormSheet, Notice } from '@/components/ui';
import { useKeyedData } from '@/lib/closing/useKeyedData';
import { formatKnownCost } from '@/lib/money';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { stopTracking } from '@/lib/stock/api';
import { MOVEMENT_LABELS, stockErrorMessage } from '@/lib/stock/messages';
import { outcomeMessage, type OutcomeMessage } from '@/lib/stock/outcome';
import { formatQuantity } from '@/lib/stock/quantity';
import { fetchOpenLots } from '@/lib/stock/reports';
import { useStockBlocked } from '@/lib/stock/useStockBlocked';
import type { ManualMovementType } from '@/lib/stock/validation';
import { spacing } from '@/theme';

import { LotCosts } from './LotCosts';
import { MovementForm } from './MovementForm';
import { PurchaseForm } from './PurchaseForm';
import { StockBadge } from './StockBadge';
import { StockSettingsForm } from './StockSettingsForm';

type Mode = 'view' | 'settings' | 'stop' | 'lots' | ManualMovementType;

/** Everything about one product's stock: quantity, movements, settings, tracking on / off. */
export function StockSheet({ product, onClose }: { product: { id: string; name: string }; onClose: () => void }) {
  const offline = useOffline();
  const item = offline.stock.items.find((i) => i.productId === product.id) ?? null;
  const [mode, setMode] = useState<Mode>('view');
  const [message, setMessage] = useState<OutcomeMessage | null>(null);
  const [stopping, setStopping] = useState(false);

  const blocked = useStockBlocked(product.id, 'la modification des réglages et des prix');
  const settingsBlocked = blocked && !offline.online ? `${blocked} Les achats, pertes, sorties et corrections restent possibles.` : blocked;
  const lots = useKeyedData(product.id, fetchOpenLots, stockErrorMessage);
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

  const title =
    mode === 'view' || mode === 'stop'
      ? product.name
      : `${mode === 'settings' ? 'Réglages du stock' : mode === 'lots' ? 'Coût du stock' : MOVEMENT_LABELS[mode]} · ${product.name}`;

  async function record(values: Parameters<typeof offline.recordMovement>[1]) {
    if (!tracked) return { ok: false as const, message: 'Le stock de ce produit n’est plus suivi.' };
    const result = await offline.recordMovement(tracked, values);
    if (result.ok) {
      lots.refresh();
      setMode('view');
      setMessage(outcomeMessage(result, values.type));
    }
    return result;
  }
  const unknownMilli = (lots.data ?? []).reduce((sum, l) => sum + (l.unit_cost_millimes === null ? l.remaining_milli : 0), 0);
  const value = (lots.data ?? []).reduce((sum, l) => sum + (l.remaining_cost_millimes ?? 0), 0);

  return (
    <FormSheet visible title={title} onClose={onClose}>
      {mode === 'settings' ? (
        <StockSettingsForm
          productId={product.id}
          item={item}
          onCancel={() => open('view')}
          onSaved={async () => {
            await offline.refreshStock();
            lots.refresh();
            setMode('view');
            setMessage({ tone: 'success', text: tracked ? 'Réglages enregistrés.' : 'Suivi du stock activé.' });
          }}
        />
      ) : tracked && mode === 'entry' ? (
        <PurchaseForm
          item={tracked}
          onCancel={() => open('view')}
          onSubmit={async (values) => {
            const result = await record(values);
            return result.ok ? null : result.message;
          }}
        />
      ) : tracked && (mode === 'exit' || mode === 'loss' || mode === 'correction') ? (
        <MovementForm key={mode} type={mode} item={tracked} onCancel={() => open('view')} onSubmit={record} />
      ) : tracked && mode === 'lots' ? (
        <>
          <AppText color="textSecondary">
            Chaque achat garde son prix. Les ventes utilisent d’abord les lots les plus anciens, dans l’ordre ci-dessous.
          </AppText>
          <Notice tone="info" message={blocked ?? lots.error} />
          <LotCosts
            lots={lots.data ?? []}
            blocked={blocked}
            onChanged={() => {
              lots.refresh();
              setMode('view');
              setMessage({ tone: 'success', text: 'Prix enregistré pour ce qui reste en stock.' });
            }}
          />
          <Button label="Retour" variant="ghost" onPress={() => open('view')} fullWidth />
        </>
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
                <DetailRow label="Stock minimum" value={formatQuantity(tracked.minMilli, tracked.unit)} />
                <DetailRow label="Déduit par vente" value={formatQuantity(tracked.perSaleMilli, tracked.unit)} />
                {lots.data ? <DetailRow label="Valeur au coût d’achat" value={formatKnownCost(value, unknownMilli > 0)} /> : null}
                {unknownMilli > 0 ? <DetailRow label="Stock sans coût connu" value={formatQuantity(unknownMilli, tracked.unit)} color="danger" /> : null}
              </View>
              <Button label="Enregistrer un achat" icon="add-circle-outline" onPress={() => open('entry')} fullWidth />
              {lots.data && lots.data.length > 0 ? (
                <Button
                  label={unknownMilli > 0 ? 'Compléter le coût d’achat' : 'Voir les lots et leurs prix'}
                  icon="pricetag-outline"
                  variant="secondary"
                  onPress={() => open('lots')}
                  fullWidth
                />
              ) : null}
              <Button label="Déclarer une perte" icon="trash-outline" variant="secondary" onPress={() => open('loss')} disabled={tracked.quantityMilli === 0} fullWidth />
              <Button label="Autre sortie de stock" icon="remove-circle-outline" variant="secondary" onPress={() => open('exit')} disabled={tracked.quantityMilli === 0} fullWidth />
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

const styles = StyleSheet.create({ block: { gap: spacing.sm } });
