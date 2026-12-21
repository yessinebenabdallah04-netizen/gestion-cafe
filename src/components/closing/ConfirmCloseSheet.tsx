import { StyleSheet, View } from 'react-native';

import { AppText, Button, FormSheet, Notice } from '@/components/ui';
import type { ClosingSummary } from '@/lib/closing/closing';
import { formatBusinessDateFr, type BusinessDate } from '@/lib/dates';
import { formatMillimes } from '@/lib/money';
import { colors, radius, spacing } from '@/theme';

type ConfirmCloseSheetProps = {
  visible: boolean;
  summary: ClosingSummary;
  today: BusinessDate;
  /** Sales of the day that are not on the server yet (French), or null. */
  warning: string | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
};

/** Last check before the closing: the key figures and what closing means. */
export function ConfirmCloseSheet({
  visible,
  summary,
  today,
  warning,
  busy,
  error,
  onClose,
  onConfirm,
}: ConfirmCloseSheetProps) {
  const t = summary.totals;
  const rows: [string, string][] = [
    ['Chiffre d’affaires brut', formatMillimes(t.revenue)],
    ['Ventes validées', String(t.sales)],
    ['Ventes annulées (non comptées)', String(t.cancelled)],
    ['Articles vendus', String(t.items)],
    ['Panier moyen', formatMillimes(summary.average)],
  ];
  return (
    <FormSheet visible={visible} title="Confirmer la clôture" onClose={busy ? () => {} : onClose}>
      <AppText variant="subheading">Journée du {formatBusinessDateFr(summary.date)}</AppText>
      <View style={styles.table}>
        {rows.map(([label, value]) => (
          <View key={label} style={styles.row}>
            <AppText color="textSecondary" style={styles.label}>
              {label}
            </AppText>
            <AppText variant="subheading">{value}</AppText>
          </View>
        ))}
      </View>
      <Notice
        tone="info"
        message={`La clôture est définitive : ces chiffres seront enregistrés tels quels et plus aucune vente ne pourra être ajoutée ou annulée pour cette journée.${
          summary.date === today ? ' Clôturez aujourd’hui seulement après la dernière vente du jour.' : ''
        }`}
      />
      <Notice tone="danger" message={warning} />
      <Notice tone="danger" message={error} />
      <Button
        label={warning ? 'Clôturer quand même' : 'Clôturer définitivement'}
        icon="lock-closed-outline"
        onPress={onConfirm}
        loading={busy}
        disabled={busy}
        fullWidth
      />
      <Button label="Annuler" variant="ghost" onPress={onClose} disabled={busy} fullWidth />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  table: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  label: { flex: 1 },
});
