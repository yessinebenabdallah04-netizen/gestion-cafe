import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Card, DetailRow, FormSheet, Section } from '@/components/ui';
import { formatDateTimeFr } from '@/lib/dates';
import { formatKnownCost, formatMillimes } from '@/lib/money';
import { formatFrDate } from '@/lib/stats/periods';
import { MOVEMENT_LABELS, STOCK_MESSAGES } from '@/lib/stock/messages';
import { formatChange, formatQuantity, UNITS } from '@/lib/stock/quantity';
import type { JournalRow } from '@/lib/stock/reports';
import { colors, spacing } from '@/theme';

const ICONS: Record<JournalRow['type'], keyof typeof Ionicons.glyphMap> = {
  initial: 'flag-outline',
  entry: 'basket-outline',
  exit: 'arrow-up-circle-outline',
  loss: 'trash-outline',
  correction: 'clipboard-outline',
  sale: 'cart-outline',
  sale_cancel: 'arrow-undo-outline',
  purchase_cancel: 'close-circle-outline',
};

/** "Coût : 2.500 DT", partial or unknown: never a zero in place of an unknown cost. */
function costLabel(m: JournalRow): string {
  if (m.totalCost !== null) return formatMillimes(m.totalCost);
  return m.knownCost > 0 ? formatKnownCost(m.knownCost, true) : 'Coût inconnu';
}

/** What the movement comes from: the sale, the supplier, the invoice… or the note typed with it. */
function noteOf(m: JournalRow): string | null {
  if (m.saleNumber !== null) return `Vente n° ${m.saleNumber}`;
  return [m.supplier, m.reference].filter(Boolean).join(' · ') || (m.reason === MOVEMENT_LABELS[m.type] ? null : m.reason);
}

/** Lines of the server's journal; a tap opens the full detail. */
export function JournalList({ rows }: { rows: readonly JournalRow[] }) {
  const [selected, setSelected] = useState<JournalRow | null>(null);
  return (
    <>
      <Card style={styles.list}>
        {rows.map((m, i) => (
          <Pressable
            key={m.id}
            accessibilityRole="button"
            accessibilityLabel={`${MOVEMENT_LABELS[m.type]}, ${m.productName}, ${formatChange(m.quantityMilli, m.unit)}, ${formatDateTimeFr(new Date(m.occurredAt))}. Voir le détail`}
            onPress={() => setSelected(m)}
            style={({ pressed }) => [styles.row, i > 0 && styles.border, pressed && styles.pressed]}>
            <Ionicons name={ICONS[m.type]} size={20} color={m.type === 'loss' ? colors.danger : colors.brand} />
            <View style={styles.flex}>
              <AppText variant="subheading">{m.productName}</AppText>
              <AppText variant="caption" color="textSecondary">
                {MOVEMENT_LABELS[m.type]} · {formatDateTimeFr(new Date(m.occurredAt))}
              </AppText>
              {noteOf(m) ? (
                <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                  {noteOf(m)}
                </AppText>
              ) : null}
            </View>
            <View style={styles.right}>
              <AppText variant="subheading" color={m.quantityMilli > 0 ? 'primary' : 'text'} style={styles.amount}>
                {formatChange(m.quantityMilli, m.unit)}
              </AppText>
              <AppText variant="caption" color="textSecondary" style={styles.amount}>
                {costLabel(m)}
              </AppText>
              {m.unknownMilli > 0 && m.knownCost > 0 ? (
                <AppText variant="caption" color="textSecondary" style={styles.missing}>
                  {formatQuantity(m.unknownMilli, m.unit)} sans coût connu
                </AppText>
              ) : null}
            </View>
          </Pressable>
        ))}
      </Card>
      {selected ? <JournalDetail movement={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

function JournalDetail({ movement: m, onClose }: { movement: JournalRow; onClose: () => void }) {
  const late = Math.abs(new Date(m.createdAt).getTime() - new Date(m.occurredAt).getTime()) > 60_000;
  return (
    <FormSheet visible title={`${MOVEMENT_LABELS[m.type]} · ${m.productName}`} onClose={onClose}>
      <Card tone="muted">
        <AppText variant="amount">{formatChange(m.quantityMilli, m.unit)}</AppText>
        <AppText variant="caption" color="textSecondary">
          Stock : {formatQuantity(m.beforeMilli, m.unit)} → {formatQuantity(m.afterMilli, m.unit)}
        </AppText>
      </Card>
      <View>
        <DetailRow label="Date" value={formatDateTimeFr(new Date(m.occurredAt))} />
        {late ? <DetailRow label="Reçu par le serveur" value={formatDateTimeFr(new Date(m.createdAt))} /> : null}
        <DetailRow label="Catégorie" value={m.categoryName} />
        <DetailRow label={`Coût par ${UNITS[m.unit].one}`} value={m.unitCost === null ? 'Inconnu' : formatMillimes(m.unitCost)} />
        <DetailRow label="Coût total" value={costLabel(m)} />
        {m.unknownMilli > 0 && m.knownCost > 0 ? <DetailRow label="Part sans coût connu" value={formatQuantity(m.unknownMilli, m.unit)} /> : null}
        {m.saleNumber !== null ? <DetailRow label="Origine" value={`Vente n° ${m.saleNumber}`} /> : null}
        {m.purchaseDate ? <DetailRow label="Date d’achat" value={formatFrDate(m.purchaseDate)} /> : null}
        {m.supplier ? <DetailRow label="Fournisseur" value={m.supplier} /> : null}
        {m.reference ? <DetailRow label="Référence" value={m.reference} /> : null}
        <DetailRow label="Remarque" value={m.reason ?? 'Aucune'} />
      </View>
      {m.lots.length > 0 ? (
        <Section title={m.quantityMilli < 0 ? 'Lots utilisés, du plus ancien au plus récent' : 'Lots qui ont repris la quantité'}>
          <Card style={styles.list}>
            {m.lots.map((lot, i) => (
              <View key={i} style={[styles.row, i > 0 && styles.border]} accessible>
                <View style={styles.flex}>
                  <AppText variant="subheading">Lot du {formatFrDate(lot.day)}</AppText>
                  {lot.reference ? (
                    <AppText variant="caption" color="textSecondary">
                      {lot.reference}
                    </AppText>
                  ) : null}
                </View>
                <View style={styles.right}>
                  <AppText style={styles.amount}>{formatQuantity(Math.abs(lot.quantityMilli), m.unit)}</AppText>
                  <AppText variant="caption" color="textSecondary" style={styles.amount}>
                    {lot.cost === null ? STOCK_MESSAGES.unknownCost : formatMillimes(lot.cost)}
                  </AppText>
                </View>
              </View>
            ))}
          </Card>
        </Section>
      ) : null}
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  list: { padding: 0, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 60, padding: spacing.md },
  border: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { opacity: 0.7 },
  flex: { flex: 1 },
  right: { alignItems: 'flex-end', maxWidth: '45%' },
  missing: { textAlign: 'right' },
  amount: { fontVariant: ['tabular-nums'], textAlign: 'right' },
});
