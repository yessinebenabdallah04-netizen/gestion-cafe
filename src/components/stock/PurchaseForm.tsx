import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FormError } from '@/components/catalog/FormError';
import { AppText, Button, Card, Chip, DetailRow, TextField } from '@/components/ui';
import { toBusinessDate } from '@/lib/dates';
import { formatMillimes } from '@/lib/money';
import { formatFrDate } from '@/lib/stats/periods';
import { formatQuantity, parseQuantityToMilli, UNITS } from '@/lib/stock/quantity';
import type { StockItem } from '@/lib/stock/stock';
import {
  PURCHASE_REFERENCE_MAX,
  purchaseTotal,
  REASON_MAX,
  SUPPLIER_MAX,
  validatePurchase,
  type PriceMode,
  type PurchaseField,
  type PurchaseInput,
  type PurchaseValues,
} from '@/lib/stock/validation';
import { spacing } from '@/theme';

/** Quantity, price, date and supplier of a purchase. `onSubmit` resolves with a French error, or null. */
export function PurchaseForm({
  item,
  initial,
  submitLabel = 'Enregistrer l’achat',
  onSubmit,
  onCancel,
}: {
  item: StockItem;
  /** Correction: what was typed before. */
  initial?: PurchaseInput;
  submitLabel?: string;
  onSubmit: (values: PurchaseValues) => Promise<string | null>;
  onCancel: () => void;
}) {
  const today = toBusinessDate();
  const [input, setInput] = useState<PurchaseInput>(
    initial ?? { quantity: '', priceMode: 'unit', price: '', date: formatFrDate(today), supplier: '', reference: '', note: '' },
  );
  const [errors, setErrors] = useState<Partial<Record<PurchaseField, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const unit = UNITS[item.unit];
  const modes: { mode: PriceMode; label: string }[] = [
    { mode: 'unit', label: `Prix par ${unit.one}` },
    { mode: 'total', label: 'Montant total' },
    { mode: 'unknown', label: 'Prix inconnu' },
  ];
  const total = purchaseTotal(input, item.unit);
  const milli = parseQuantityToMilli(input.quantity, item.unit);

  function change(patch: Partial<PurchaseInput>) {
    setInput((current) => ({ ...current, ...patch }));
    setErrors((current) => {
      const next = { ...current };
      for (const key of Object.keys(patch)) delete next[(key === 'priceMode' ? 'price' : key) as PurchaseField];
      return next;
    });
  }

  async function submit() {
    if (saving) return;
    const checked = validatePurchase(input, item, today);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    setFailure(null);
    setSaving(true);
    const error = await onSubmit(checked.values);
    setSaving(false);
    setFailure(error);
  }

  return (
    <>
      <TextField
        label={`Quantité achetée (${unit.many})`}
        value={input.quantity}
        onChangeText={(quantity) => change({ quantity })}
        placeholder={unit.whole ? 'Ex. : 24' : 'Ex. : 2,5'}
        keyboardType={unit.whole ? 'number-pad' : 'decimal-pad'}
        maxLength={10}
        error={errors.quantity}
        hint={initial ? undefined : `Stock disponible : ${formatQuantity(item.quantityMilli, item.unit)}${milli ? ` → ${formatQuantity(item.quantityMilli + milli, item.unit)}` : ''}`}
      />
      <View style={styles.field}>
        <AppText variant="subheading">Prix d’achat</AppText>
        <View style={styles.chips} accessibilityRole="radiogroup">
          {modes.map(({ mode, label }) => (
            <Chip key={mode} label={label} selected={input.priceMode === mode} onPress={() => change({ priceMode: mode })} />
          ))}
        </View>
      </View>
      {input.priceMode === 'unknown' ? (
        <AppText variant="caption" color="textSecondary">
          Le stock augmente, mais les ventes de ce lot ne compteront pas dans le bénéfice tant que son prix reste inconnu. Vous pourrez le compléter
          pour ce qui restera en stock.
        </AppText>
      ) : (
        <TextField
          label={input.priceMode === 'unit' ? `Prix d’achat par ${unit.one} (DT)` : 'Montant total payé (DT)'}
          value={input.price}
          onChangeText={(price) => change({ price })}
          placeholder="Ex. : 0.850"
          keyboardType="decimal-pad"
          maxLength={14}
          error={errors.price}
        />
      )}
      {total !== null ? (
        <Card tone="muted">
          <DetailRow label="Coût total de l’achat" value={formatMillimes(total)} strong />
        </Card>
      ) : null}
      <TextField
        label="Date d’achat"
        value={input.date}
        onChangeText={(date) => change({ date })}
        placeholder="JJ/MM/AAAA"
        keyboardType="numbers-and-punctuation"
        maxLength={10}
        autoCorrect={false}
        error={errors.date}
        hint="Les achats les plus anciens sont utilisés en premier."
      />
      <TextField
        label="Fournisseur (facultatif)"
        value={input.supplier}
        onChangeText={(supplier) => change({ supplier })}
        maxLength={SUPPLIER_MAX}
        error={errors.supplier}
      />
      <TextField
        label="Référence ou n° de facture (facultatif)"
        value={input.reference}
        onChangeText={(reference) => change({ reference })}
        maxLength={PURCHASE_REFERENCE_MAX}
        autoCorrect={false}
        error={errors.reference}
      />
      <TextField label="Remarque (facultatif)" value={input.note} onChangeText={(note) => change({ note })} maxLength={REASON_MAX} error={errors.note} />
      <FormError message={failure} />
      <Button label={submitLabel} icon="checkmark" onPress={submit} loading={saving} fullWidth />
      <Button label="Retour" variant="ghost" onPress={onCancel} disabled={saving} fullWidth />
    </>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
