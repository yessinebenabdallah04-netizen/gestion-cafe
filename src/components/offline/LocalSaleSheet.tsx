import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, FormSheet, Notice } from '@/components/ui';
import { formatDateTimeFr } from '@/lib/dates';
import { formatMillimes } from '@/lib/money';
import { STOCK_INSUFFICIENT } from '@/lib/offline/classify';
import { useOffline } from '@/lib/offline/OfflineProvider';
import type { LocalSale } from '@/lib/offline/store';
import { itemCountLabel } from '@/lib/sales/messages';
import { colors, radius, spacing } from '@/theme';

export function localSaleTitle(sale: LocalSale): string {
  return sale.serverSaleNumber !== null ? `Vente n° ${sale.serverSaleNumber}` : `Vente locale ${sale.id.slice(0, 8)}`;
}

export const LOCAL_STATUS: Record<LocalSale['status'], { label: string; danger: boolean }> = {
  pending: { label: 'En attente', danger: false },
  syncing: { label: 'Envoi en cours', danger: false },
  synced: { label: 'Synchronisée', danger: false },
  rejected: { label: 'Action requise', danger: true },
};

/** Read-only details of a sale made on this device, exactly as it was saved. */
export function LocalSaleSheet({ sale, onClose }: { sale: LocalSale; onClose: () => void }) {
  const status = LOCAL_STATUS[sale.status];
  const counted = sale.status === 'synced';
  // Lack of stock is the only refusal the owner can solve: the sale can then be sent again.
  const resendable = sale.status === 'rejected' && sale.lastErrorCode === STOCK_INSUFFICIENT;
  const { resendSale } = useOffline();
  const [resending, setResending] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);

  async function resend() {
    setResending(true);
    setResendError(await resendSale(sale.id));
    setResending(false);
  }
  return (
    <FormSheet visible title={localSaleTitle(sale)} onClose={onClose}>
      <View style={styles.meta}>
        <AppText color="textSecondary">{formatDateTimeFr(new Date(sale.soldAt))}</AppText>
        <View style={[styles.badge, status.danger ? styles.badgeDanger : styles.badgeNeutral]}>
          <AppText variant="caption" style={[styles.badgeText, { color: status.danger ? colors.danger : colors.primary }]}>
            {status.label}
          </AppText>
        </View>
      </View>

      {sale.status === 'rejected' ? (
        <Notice
          tone="danger"
          message={resendable ? sale.lastErrorMessage : `${sale.lastErrorMessage ?? 'Refusée par le serveur.'} Aucune nouvelle tentative automatique : le serveur refuserait de la même façon. La vente reste enregistrée ici, sans modification.`}
        />
      ) : sale.status === 'synced' ? (
        <Notice
          tone="success"
          message={`Confirmée par le serveur${sale.syncedAt ? ` le ${formatDateTimeFr(new Date(sale.syncedAt))}` : ''} (vente n° ${sale.serverSaleNumber}). Elle apparaît dans l’historique et les statistiques.`}
        />
      ) : (
        <Notice
          tone="info"
          message={`Enregistrée sur cet appareil, en attente de synchronisation. Pas encore comptée dans le chiffre d’affaires.${
            sale.lastErrorMessage ? ` Dernier essai : ${sale.lastErrorMessage}` : ''
          }`}
        />
      )}

      {resendable ? (
        <View style={styles.resend}>
          <AppText color="textSecondary">
            Ajoutez une entrée de stock ou corrigez le stock dans l’onglet Stock, puis renvoyez la vente. Elle garde sa
            date et son montant, et ne sera enregistrée qu’une seule fois.
          </AppText>
          <Notice tone="danger" message={resendError} />
          <Button label="Renvoyer la vente" icon="refresh" onPress={resend} loading={resending} fullWidth />
        </View>
      ) : null}

      <View style={styles.items}>
        {sale.items.map((item) => (
          <View key={item.id} style={styles.itemRow}>
            <View style={styles.flex}>
              <AppText variant="subheading">{item.productName}</AppText>
              <AppText variant="caption" color="textSecondary">
                {item.quantity} × {formatMillimes(item.unitPriceMillimes)}
              </AppText>
            </View>
            <AppText variant="subheading" style={styles.amount}>
              {formatMillimes(item.subtotalMillimes)}
            </AppText>
          </View>
        ))}
      </View>
      <View style={styles.totalRow}>
        <AppText variant="heading">Total · {itemCountLabel(sale.itemCount)}</AppText>
        <AppText variant="heading" color={counted ? 'primary' : 'textSecondary'} style={styles.amount}>
          {formatMillimes(sale.totalMillimes)}
        </AppText>
      </View>
      <AppText variant="caption" color="textSecondary">
        Journée (heure de Tunis) : {sale.businessDate.split('-').reverse().join('/')} · Essais d’envoi : {sale.attempts}
        {sale.lastAttemptAt ? ` · Dernier essai : ${formatDateTimeFr(new Date(sale.lastAttemptAt))}` : ''} · Identifiant :{' '}
        {sale.id}
      </AppText>
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  badge: { borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  badgeNeutral: { backgroundColor: colors.primarySoft },
  badgeDanger: { backgroundColor: colors.dangerSoft },
  badgeText: { fontWeight: '700' },
  resend: { gap: spacing.sm },
  items: { gap: spacing.md, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  totalRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  amount: { fontVariant: ['tabular-nums'] },
});
