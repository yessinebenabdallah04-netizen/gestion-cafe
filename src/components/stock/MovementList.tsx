import { StyleSheet, View } from 'react-native';

import { AppText, Button, Card } from '@/components/ui';
import { formatDateTimeFr } from '@/lib/dates';
import type { LocalMovement, LocalMovementStatus } from '@/lib/offline/stockStore';
import { MOVEMENT_LABELS } from '@/lib/stock/messages';
import { formatChange, formatQuantity } from '@/lib/stock/quantity';
import { colors, radius, spacing } from '@/theme';
import type { StockMovement } from '@/types/models';

/** Lines of the server's stock journal. */
export function MovementList({ movements, showProduct }: { movements: readonly StockMovement[]; showProduct: boolean }) {
  return (
    <Card style={styles.list}>
      {movements.map((m, i) => (
        <View key={m.id} style={[styles.row, i > 0 && styles.border]} accessible>
          <View style={styles.flex}>
            <AppText variant="subheading">{showProduct ? m.product_name_snapshot : MOVEMENT_LABELS[m.type]}</AppText>
            <AppText variant="caption" color="textSecondary">
              {showProduct ? `${MOVEMENT_LABELS[m.type]} · ` : ''}
              {formatDateTimeFr(new Date(m.occurred_at))}
            </AppText>
            {m.reason && !(m.type === 'initial' && m.reason === MOVEMENT_LABELS.initial) ? (
              <AppText variant="caption" color="textSecondary">
                Motif : {m.reason}
              </AppText>
            ) : null}
          </View>
          <View style={styles.right}>
            <AppText variant="subheading" color={m.quantity_milli < 0 ? 'text' : 'primary'} style={styles.amount}>
              {formatChange(m.quantity_milli, m.unit)}
            </AppText>
            <AppText variant="caption" color="textSecondary" style={styles.amount}>
              Stock : {formatQuantity(m.after_milli, m.unit)}
            </AppText>
          </View>
        </View>
      ))}
    </Card>
  );
}

const LOCAL_STATUS: Record<LocalMovementStatus, string> = {
  pending: 'En attente',
  syncing: 'Envoi en cours',
  synced: 'Synchronisé',
  rejected: 'Action requise',
  dismissed: 'Ignoré',
};

function localQuantity(m: LocalMovement): string {
  if (m.type === 'correction') return `= ${formatQuantity(m.quantityMilli, m.unit)}`;
  return formatChange(m.type === 'entry' ? m.quantityMilli : -m.quantityMilli, m.unit);
}

/** Movements recorded on this device, with their synchronisation status. */
export function LocalMovementList({
  movements,
  onDismiss,
}: {
  movements: readonly LocalMovement[];
  onDismiss: (id: string) => void;
}) {
  return (
    <Card style={styles.list}>
      {movements.map((m, i) => {
        const rejected = m.status === 'rejected';
        return (
          <View key={m.id} style={[styles.localRow, i > 0 && styles.border]}>
            <View style={styles.line}>
              <View style={styles.flex}>
                <AppText variant="subheading">{m.productName}</AppText>
                <AppText variant="caption" color="textSecondary">
                  {MOVEMENT_LABELS[m.type]} · {formatDateTimeFr(new Date(m.occurredAt))}
                </AppText>
              </View>
              <View style={styles.right}>
                <AppText variant="subheading" color="textSecondary" style={styles.amount}>
                  {localQuantity(m)}
                </AppText>
                <View style={[styles.badge, rejected && styles.badgeDanger]}>
                  <AppText variant="caption" style={[styles.badgeText, rejected && { color: colors.danger }]}>
                    {LOCAL_STATUS[m.status]}
                  </AppText>
                </View>
              </View>
            </View>
            {m.lastErrorMessage && m.status !== 'synced' ? (
              <AppText variant="caption" color={rejected ? 'danger' : 'textSecondary'}>
                {m.lastErrorMessage}
              </AppText>
            ) : null}
            {rejected ? (
              <Button
                label="J’ai vérifié, ne plus afficher"
                variant="ghost"
                icon="checkmark"
                accessibilityLabel={`Ne plus afficher ce mouvement refusé : ${m.productName}`}
                onPress={() => onDismiss(m.id)}
              />
            ) : null}
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { padding: 0, gap: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 64,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  localRow: { gap: spacing.sm, paddingVertical: spacing.md, paddingHorizontal: spacing.lg },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  border: { borderTopWidth: 1, borderTopColor: colors.border },
  flex: { flex: 1 },
  right: { alignItems: 'flex-end', gap: 2 },
  amount: { fontVariant: ['tabular-nums'] },
  badge: { borderRadius: radius.pill, paddingHorizontal: spacing.sm, backgroundColor: colors.surfaceMuted },
  badgeDanger: { backgroundColor: colors.dangerSoft },
  badgeText: { color: colors.textSecondary, fontWeight: '700' },
});
