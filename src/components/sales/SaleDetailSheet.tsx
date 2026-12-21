import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, FormSheet, Notice, TextField } from '@/components/ui';
import { formatDateTimeFr } from '@/lib/dates';
import { formatMillimes } from '@/lib/money';
import * as api from '@/lib/sales/api';
import { CANCEL_REASON_MAX, itemCountLabel, saleErrorMessage } from '@/lib/sales/messages';
import { colors, radius, spacing } from '@/theme';
import type { Sale, SaleItem } from '@/types/models';

type SaleDetailSheetProps = {
  sale: Sale;
  onClose: () => void;
  onCancelled: (sale: Sale) => void;
};

/**
 * Details of a recorded sale. Names and prices are the snapshots stored with
 * the sale, so they never change when a product is edited later.
 */
export function SaleDetailSheet({ sale, onClose, onCancelled }: SaleDetailSheetProps) {
  const [items, setItems] = useState<SaleItem[] | null>(null);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  // A closed day's sales are final (Phase 8): no cancel button for them. The
  // database refuses the change anyway; this only avoids offering it.
  const [dayClosed, setDayClosed] = useState<boolean | null>(null);
  const validated = sale.status === 'validated';

  useEffect(() => {
    if (!validated) return;
    let active = true;
    api.isDayClosed(sale.business_date).then(
      (closed) => {
        if (active) setDayClosed(closed);
      },
      () => {
        // Unknown: keep the button; the server still refuses a closed day.
        if (active) setDayClosed(false);
      },
    );
    return () => {
      active = false;
    };
  }, [sale.business_date, validated]);

  useEffect(() => {
    let active = true;
    api.fetchSaleItems(sale.id).then(
      (rows) => {
        if (active) setItems(rows);
      },
      (error: unknown) => {
        if (active) setItemsError(saleErrorMessage(error, 'load'));
      },
    );
    return () => {
      active = false;
    };
  }, [sale.id, attempt]);

  async function confirmCancel() {
    if (busy) return;
    const trimmed = reason.trim().replace(/\s+/g, ' ');
    if (trimmed.length > CANCEL_REASON_MAX) {
      setCancelError(`Le motif ne doit pas dépasser ${CANCEL_REASON_MAX} caractères.`);
      return;
    }
    setBusy(true);
    setCancelError(null);
    try {
      const updated = await api.cancelSale(sale.id, trimmed || null);
      setCancelling(false);
      onCancelled(updated);
    } catch (error) {
      setCancelError(saleErrorMessage(error, 'cancel'));
    } finally {
      setBusy(false);
    }
  }

  const cancelled = sale.status === 'cancelled';

  return (
    <FormSheet visible title={`Vente n° ${sale.sale_number}`} onClose={busy ? () => undefined : onClose}>
      <View style={styles.meta}>
        <AppText color="textSecondary">{formatDateTimeFr(new Date(sale.sold_at))}</AppText>
        <View style={[styles.status, cancelled ? styles.statusCancelled : styles.statusValidated]}>
          <AppText variant="caption" style={{ color: cancelled ? colors.danger : colors.primary, fontWeight: '700' }}>
            {cancelled ? 'Annulée' : 'Validée'}
          </AppText>
        </View>
      </View>

      {cancelled ? (
        <Notice
          tone="info"
          message={`Annulée le ${formatDateTimeFr(new Date(sale.cancelled_at ?? sale.updated_at))}${
            sale.cancel_reason ? ` · Motif : ${sale.cancel_reason}` : ''
          }. Cette vente n’est plus comptée dans le chiffre d’affaires ni dans les statistiques.`}
        />
      ) : null}

      {items === null ? (
        itemsError ? (
          <View style={styles.block}>
            <Notice tone="danger" message={itemsError} />
            <Button
              label="Réessayer"
              variant="secondary"
              icon="refresh"
              onPress={() => {
                setItemsError(null);
                setAttempt((n) => n + 1);
              }}
            />
          </View>
        ) : (
          <AppText color="textSecondary">Chargement des produits de la vente…</AppText>
        )
      ) : (
        <View style={styles.items}>
          {items.map((item) => (
            <View key={item.id} style={styles.itemRow}>
              <View style={styles.flex}>
                <AppText variant="subheading">{item.product_name_snapshot}</AppText>
                <AppText variant="caption" color="textSecondary">
                  {item.quantity} × {formatMillimes(item.unit_price_millimes)}
                </AppText>
              </View>
              <AppText variant="subheading" style={styles.amount}>
                {formatMillimes(item.subtotal_millimes)}
              </AppText>
            </View>
          ))}
        </View>
      )}

      <View style={styles.totalRow}>
        <AppText variant="heading">Total · {itemCountLabel(sale.item_count)}</AppText>
        <AppText
          variant="heading"
          color={cancelled ? 'textSecondary' : 'primary'}
          style={[styles.amount, cancelled && styles.struck]}>
          {formatMillimes(sale.total_millimes)}
        </AppText>
      </View>

      {!cancelled && dayClosed ? (
        <Notice
          tone="info"
          message="Journée clôturée : cette vente est définitive et ne peut plus être annulée ni modifiée."
        />
      ) : null}

      {!cancelled && dayClosed === false ? (
        cancelling ? (
          <View style={styles.block}>
            <AppText>
              La vente restera dans l’historique, marquée « Annulée », mais ne comptera plus dans le chiffre d’affaires
              ni dans les statistiques. Les quantités déduites du stock seront rétablies.
            </AppText>
            <TextField
              label="Motif (facultatif)"
              value={reason}
              onChangeText={(text) => {
                setReason(text);
                setCancelError(null);
              }}
              placeholder="Ex. : erreur de saisie"
              maxLength={CANCEL_REASON_MAX}
            />
            <Notice tone="danger" message={cancelError} />
            <Button
              label="Confirmer l’annulation"
              variant="danger"
              icon="close-circle"
              onPress={confirmCancel}
              loading={busy}
              fullWidth
            />
            <Button label="Retour" variant="ghost" onPress={() => setCancelling(false)} disabled={busy} fullWidth />
          </View>
        ) : (
          <Button
            label="Annuler la vente"
            variant="danger"
            icon="close-circle-outline"
            onPress={() => setCancelling(true)}
            fullWidth
          />
        )
      ) : null}
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  status: { borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  statusValidated: { backgroundColor: colors.primarySoft },
  statusCancelled: { backgroundColor: colors.dangerSoft },
  items: { gap: spacing.md, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  totalRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  amount: { fontVariant: ['tabular-nums'] },
  struck: { textDecorationLine: 'line-through' },
  block: { gap: spacing.sm },
});
