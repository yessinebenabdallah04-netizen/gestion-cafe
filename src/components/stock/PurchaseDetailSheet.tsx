import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FormError } from '@/components/catalog/FormError';
import { AppText, Button, Card, DetailRow, FormSheet, Notice, TextField } from '@/components/ui';
import { priceInputFromMillimes } from '@/lib/catalog/validation';
import { useKeyedData } from '@/lib/closing/useKeyedData';
import { formatDateTimeFr } from '@/lib/dates';
import { formatKnownCost, formatMillimes } from '@/lib/money';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { formatFrDate } from '@/lib/stats/periods';
import { stockErrorMessage } from '@/lib/stock/messages';
import { formatMilli, formatQuantity, UNITS } from '@/lib/stock/quantity';
import { cancelPurchase, fetchOpenLots, replacePurchase, type PurchaseRow } from '@/lib/stock/reports';
import { useStockBlocked } from '@/lib/stock/useStockBlocked';
import { REASON_MAX, type PurchaseInput, type PurchaseValues } from '@/lib/stock/validation';
import { spacing } from '@/theme';

import { LotCosts } from './LotCosts';
import { PurchaseBadge } from './PurchaseBadge';
import { PurchaseForm } from './PurchaseForm';

/** What the form showed when the purchase was entered. */
function inputOf(p: PurchaseRow): PurchaseInput {
  // The total is exact; the unit price may have been rounded from it.
  const byUnit = p.unitCost !== null && Math.round((p.quantityMilli * p.unitCost) / 1000) === p.totalCost;
  return {
    quantity: formatMilli(p.quantityMilli).replace(/\s/g, ''),
    priceMode: p.totalCost === null ? 'unknown' : byUnit ? 'unit' : 'total',
    price: p.totalCost === null || p.unitCost === null ? '' : priceInputFromMillimes(byUnit ? p.unitCost : p.totalCost),
    date: formatFrDate(p.day),
    supplier: p.supplier ?? '',
    reference: p.reference ?? '',
    note: p.note ?? '',
  };
}

/** One purchase: figures, and its corrections. `onChanged` closes the sheet with a message. */
export function PurchaseDetailSheet({
  purchase: p,
  onClose,
  onChanged,
}: {
  purchase: PurchaseRow;
  onClose: () => void;
  onChanged: (message: string) => void;
}) {
  const { stock, refreshStock } = useOffline();
  const [mode, setMode] = useState<'view' | 'cancel' | 'edit'>('view');
  const item = stock.items.find((i) => i.productId === p.productId && i.tracking) ?? null;
  const lots = useKeyedData(p.productId, fetchOpenLots, stockErrorMessage);
  const own = (lots.data ?? []).filter((l) => l.source === 'purchase' && l.fifo_seq === p.seq);
  const offlineReason = useStockBlocked(p.productId, 'la correction ou l’annulation de cet achat');
  const blocked = offlineReason ?? (item ? null : 'Le stock de ce produit n’est plus suivi : cet achat ne peut plus être modifié.');
  const unused = p.remainingMilli === p.quantityMilli && item?.unit === p.unit;

  const changed = async (message: string) => {
    await refreshStock();
    onChanged(message);
  };

  if (mode === 'edit' && item) {
    return (
      <FormSheet visible title={`Corriger l’achat · ${p.productName}`} onClose={onClose}>
        <EditPurchase purchase={p} item={item} onCancel={() => setMode('view')} onSaved={() => changed('Achat corrigé. L’ancienne saisie reste visible, annulée.')} />
      </FormSheet>
    );
  }

  return (
    <FormSheet visible title={`Achat · ${p.productName}`} onClose={onClose}>
      <Card tone="muted">
        <AppText variant="caption" color="textSecondary">
          Coût total
        </AppText>
        <AppText variant="amount">{p.totalCost === null ? 'Inconnu' : formatMillimes(p.totalCost)}</AppText>
        <PurchaseBadge status={p.status} />
      </Card>
      <View>
        <DetailRow label="Quantité achetée" value={formatQuantity(p.quantityMilli, p.unit)} />
        <DetailRow label={`Prix par ${UNITS[p.unit].one}`} value={p.unitCost === null ? 'Inconnu' : formatMillimes(p.unitCost)} />
        <DetailRow label="Date d’achat" value={p.purchaseDate ? formatFrDate(p.purchaseDate) : 'Non renseignée'} />
        <DetailRow label="Fournisseur" value={p.supplier ?? 'Non renseigné'} />
        <DetailRow label="Référence" value={p.reference ?? 'Non renseignée'} />
        {p.note ? <DetailRow label="Remarque" value={p.note} /> : null}
        <DetailRow label="Enregistré le" value={formatDateTimeFr(new Date(p.occurredAt))} />
        <DetailRow label="Reste en stock" value={formatQuantity(p.remainingMilli, p.unit)} />
        {p.cancelledMilli > 0 ? <DetailRow label="Quantité annulée" value={formatQuantity(p.cancelledMilli, p.unit)} /> : null}
        {p.cancelledMilli > 0 || p.costCorrected ? <DetailRow label="Compté dans les achats" value={formatKnownCost(p.netCost, p.unknownMilli > 0)} /> : null}
        {p.costCorrected && p.unknownMilli > 0 ? <DetailRow label="Part sans coût connu" value={formatQuantity(p.unknownMilli, p.unit)} /> : null}
      </View>

      {p.remainingMilli === 0 ? (
        <Notice
          tone="info"
          message={
            p.status === 'cancelled'
              ? 'Cet achat est annulé. Il reste dans l’historique et ne compte plus.'
              : 'Il ne reste rien de cet achat en stock : il ne peut plus être modifié ni annulé. Son coût est gardé avec les ventes.'
          }
        />
      ) : (
        <>
          <Notice tone="info" message={blocked} />
          {mode === 'cancel' ? (
            <CancelPurchase purchase={p} onBack={() => setMode('view')} onSaved={() => changed('Achat annulé : ce qui restait a été retiré du stock.')} />
          ) : (
            <>
              {unused ? (
                <Button label="Corriger cet achat" icon="create-outline" variant="secondary" onPress={() => setMode('edit')} disabled={blocked !== null} fullWidth />
              ) : lots.error ? (
                <Notice tone="info" message={lots.error} />
              ) : own.length > 0 ? (
                <>
                  <AppText variant="subheading">Prix de ce qui reste</AppText>
                  <LotCosts lots={own} blocked={blocked} onChanged={() => void changed('Prix enregistré pour ce qui reste en stock.')} />
                </>
              ) : null}
              <Button label="Annuler cet achat" icon="close-circle-outline" variant="danger" onPress={() => setMode('cancel')} disabled={blocked !== null} fullWidth />
            </>
          )}
        </>
      )}
    </FormSheet>
  );
}

function CancelPurchase({ purchase: p, onBack, onSaved }: { purchase: PurchaseRow; onBack: () => void; onSaved: () => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [id] = useState(randomUUID); // the same request keeps its id when it is sent again
  const used = p.quantityMilli - p.cancelledMilli - p.remainingMilli;

  async function submit() {
    if (saving) return;
    setFailure(null);
    setSaving(true);
    try {
      await cancelPurchase({ id, purchase_id: p.id, remaining_milli: p.remainingMilli, reason: reason.trim() || null });
      await onSaved();
    } catch (error) {
      setFailure(stockErrorMessage(error));
      setSaving(false);
    }
  }

  return (
    <View style={styles.block}>
      <AppText>
        Quantité retirée du stock : {formatQuantity(p.remainingMilli, p.unit)}.
        {used > 0 ? ` Ce qui est déjà sorti (${formatQuantity(used, p.unit)}) garde son coût, et les ventes ne changent pas.` : ''}
      </AppText>
      <TextField label="Motif (facultatif)" value={reason} onChangeText={setReason} placeholder="Ex. : erreur de saisie" maxLength={REASON_MAX} />
      <FormError message={failure} />
      <Button label="Confirmer l’annulation" icon="close-circle-outline" variant="danger" onPress={submit} loading={saving} fullWidth />
      <Button label="Garder cet achat" variant="ghost" onPress={onBack} disabled={saving} fullWidth />
    </View>
  );
}

function EditPurchase({
  purchase: p,
  item,
  onCancel,
  onSaved,
}: {
  purchase: PurchaseRow;
  item: Parameters<typeof PurchaseForm>[0]['item'];
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  // Same request after a lost answer = same ids: never entered twice.
  const request = useRef<{ content: string; cancelId: string; entryId: string } | null>(null);

  async function submit(values: PurchaseValues): Promise<string | null> {
    const content = JSON.stringify(values);
    if (request.current?.content !== content) request.current = { content, cancelId: randomUUID(), entryId: randomUUID() };
    const { cancelId, entryId } = request.current;
    const { cost, date, reference, supplier } = values.purchase;
    try {
      await replacePurchase(
        { id: cancelId, purchase_id: p.id, remaining_milli: p.remainingMilli, reason: 'Correction de la saisie' },
        {
          id: entryId,
          product_id: p.productId,
          type: 'entry',
          unit: p.unit,
          quantity_milli: values.quantityMilli,
          expected_milli: null,
          reason: values.reason,
          occurred_at: new Date().toISOString(),
          ...(cost && ('unitMillimes' in cost ? { unit_cost_millimes: cost.unitMillimes } : { total_cost_millimes: cost.totalMillimes })),
          ...(date && { purchase_date: date }),
          ...(reference && { reference }),
          ...(supplier && { supplier }),
        },
      );
      await onSaved();
      return null;
    } catch (error) {
      return stockErrorMessage(error);
    }
  }

  return <PurchaseForm item={item} initial={inputOf(p)} submitLabel="Enregistrer la correction" onSubmit={submit} onCancel={onCancel} />;
}

const styles = StyleSheet.create({ block: { gap: spacing.sm } });
