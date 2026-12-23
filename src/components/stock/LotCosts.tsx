import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FormError } from '@/components/catalog/FormError';
import { AppText, Button, Card, TextField } from '@/components/ui';
import { formatMillimes } from '@/lib/money';
import { formatFrDate } from '@/lib/stats/periods';
import { stockErrorMessage } from '@/lib/stock/messages';
import { formatQuantity, UNITS } from '@/lib/stock/quantity';
import { setLotCost, type OpenLot } from '@/lib/stock/reports';
import { parseLotPrice } from '@/lib/stock/validation';
import { colors, spacing } from '@/theme';

const SOURCES: Record<OpenLot['source'], string> = {
  purchase: 'Achat',
  opening: 'Stock initial',
  correction: 'Trouvé au comptage',
  legacy: 'Stock d’avant les lots',
  restored: 'Vente annulée',
};

/** What remains of each lot, in the order it will be sold, with its price: known, or to complete. */
export function LotCosts({
  lots,
  blocked,
  onChanged,
}: {
  lots: readonly OpenLot[];
  /** Why prices cannot be changed now, or null. */
  blocked: string | null;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <Card style={styles.list}>
      {lots.map((lot, i) => (
        <View key={lot.id} style={[styles.lot, i > 0 && styles.border]}>
          <View style={styles.line}>
            <View style={styles.flex}>
              <AppText variant="subheading">{formatQuantity(lot.remaining_milli, lot.unit)}</AppText>
              <AppText variant="caption" color="textSecondary">
                {SOURCES[lot.source]} du {formatFrDate(lot.stock_date)}
                {lot.reference ? ` · ${lot.reference}` : ''}
              </AppText>
            </View>
            <View style={styles.right}>
              {lot.unit_cost_millimes === null ? (
                <AppText variant="caption" color="danger">
                  Coût inconnu
                </AppText>
              ) : (
                <>
                  <AppText variant="subheading">{formatMillimes(lot.remaining_cost_millimes ?? 0)}</AppText>
                  <AppText variant="caption" color="textSecondary">
                    {formatMillimes(lot.unit_cost_millimes)} / {UNITS[lot.unit].one}
                  </AppText>
                </>
              )}
            </View>
          </View>
          {editing === lot.id ? (
            <LotPriceForm
              lot={lot}
              onCancel={() => setEditing(null)}
              onSaved={() => {
                setEditing(null);
                onChanged();
              }}
            />
          ) : (
            <Button
              label={lot.unit_cost_millimes === null ? 'Compléter le prix' : 'Corriger le prix'}
              accessibilityLabel={`${lot.unit_cost_millimes === null ? 'Compléter' : 'Corriger'} le prix du lot du ${formatFrDate(lot.stock_date)}`}
              icon="pricetag-outline"
              variant="ghost"
              disabled={blocked !== null}
              onPress={() => setEditing(lot.id)}
            />
          )}
        </View>
      ))}
    </Card>
  );
}

function LotPriceForm({ lot, onSaved, onCancel }: { lot: OpenLot; onSaved: () => void; onCancel: () => void }) {
  const [price, setPrice] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Same request after a lost answer = same id.
  const request = useRef<{ price: number; id: string } | null>(null);

  async function submit() {
    if (saving) return;
    const checked = parseLotPrice(price);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    if (request.current?.price !== checked.millimes) request.current = { price: checked.millimes, id: randomUUID() };
    setFailure(null);
    setSaving(true);
    try {
      await setLotCost(request.current.id, lot, checked.millimes);
      onSaved();
    } catch (e) {
      setFailure(stockErrorMessage(e));
      setSaving(false);
    }
  }

  return (
    <View style={styles.form}>
      <TextField
        label={`Prix d’achat par ${UNITS[lot.unit].one} (DT)`}
        value={price}
        onChangeText={(text) => {
          setPrice(text);
          setError(undefined);
        }}
        placeholder="Ex. : 0.850"
        keyboardType="decimal-pad"
        maxLength={12}
        error={error}
        hint={`Pour les ${formatQuantity(lot.remaining_milli, lot.unit)} qui restent. Les ventes passées gardent leur coût.`}
      />
      <FormError message={failure} />
      <Button label="Enregistrer ce prix" icon="checkmark" onPress={submit} loading={saving} fullWidth />
      <Button label="Annuler" variant="ghost" onPress={onCancel} disabled={saving} fullWidth />
    </View>
  );
}

const styles = StyleSheet.create({
  list: { padding: 0, gap: 0 },
  lot: { gap: spacing.sm, padding: spacing.md },
  border: { borderTopWidth: 1, borderTopColor: colors.border },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  flex: { flex: 1 },
  right: { alignItems: 'flex-end' },
  form: { gap: spacing.sm },
});
