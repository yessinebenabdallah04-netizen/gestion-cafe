import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FormError } from '@/components/catalog/FormError';
import { AppText, Button, Chip, Notice, TextField } from '@/components/ui';
import { priceInputFromMillimes } from '@/lib/catalog/validation';
import { saveStockSettings } from '@/lib/stock/api';
import { stockErrorMessage } from '@/lib/stock/messages';
import { formatMilli, UNIT_KEYS, UNITS } from '@/lib/stock/quantity';
import type { StockItem } from '@/lib/stock/stock';
import { needsCount, validateSettings, type SettingsInput } from '@/lib/stock/validation';
import { spacing } from '@/theme';

/** Editable text of a stored quantity: no thousands separator. */
const inputOf = (milli: number) => formatMilli(milli).replace(/\s/g, '');

/** Starts tracking a product, or changes its unit, minimum, quantity per sale and purchase price. */
export function StockSettingsForm({
  productId,
  item,
  onSaved,
  onCancel,
}: {
  productId: string;
  item: StockItem | null;
  onSaved: () => Promise<void>;
  onCancel: () => void;
}) {
  const [input, setInput] = useState<SettingsInput>({
    unit: item?.unit ?? 'piece',
    quantity: '',
    min: item ? inputOf(item.minMilli) : '',
    perSale: item ? inputOf(item.perSaleMilli) : '1',
    purchasePrice: item && item.purchasePriceMillimes !== null ? priceInputFromMillimes(item.purchasePriceMillimes) : '',
  });
  const [errors, setErrors] = useState<Partial<Record<keyof SettingsInput, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Same request after a lost answer = same id: the initial stock is never counted twice.
  const request = useRef<{ content: string; id: string } | null>(null);

  const counting = needsCount(item, input.unit);
  const newUnit = item !== null && item.unit !== input.unit;
  // The price belongs to the counted stock: asked when it is counted from zero, never later.
  const pricing = item === null || newUnit;
  const unit = UNITS[input.unit];
  const example = unit.whole ? 'Ex. : 24' : 'Ex. : 2,5';
  const keyboard = unit.whole ? 'number-pad' : 'decimal-pad';

  function change(patch: Partial<SettingsInput>) {
    setInput((current) => ({ ...current, ...patch }));
    setErrors((current) => {
      const next = { ...current };
      for (const key of Object.keys(patch) as (keyof SettingsInput)[]) delete next[key];
      return next;
    });
  }

  async function submit() {
    if (saving) return;
    const checked = validateSettings(input, item);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    const content = JSON.stringify(checked.values);
    if (request.current?.content !== content) request.current = { content, id: randomUUID() };
    setErrors({});
    setFailure(null);
    setSaving(true);
    try {
      const price = checked.values.purchase_price_millimes;
      // For a new unit, the server only takes a cost sent as such: the recorded price could be the old unit's.
      await saveStockSettings(request.current.id, productId, { ...checked.values, ...(newUnit && price && checked.values.quantity_milli ? { unit_cost_millimes: price } : {}) });
      await onSaved();
    } catch (error) {
      setFailure(stockErrorMessage(error));
      setSaving(false);
    }
  }

  return (
    <>
      <View style={styles.field}>
        <AppText variant="subheading">Unité de stock</AppText>
        <View style={styles.chips} accessibilityRole="radiogroup">
          {UNIT_KEYS.map((key) => (
            <Chip key={key} label={UNITS[key].label} selected={key === input.unit} onPress={() => change(item ? { unit: key, purchasePrice: key === item.unit && item.purchasePriceMillimes !== null ? priceInputFromMillimes(item.purchasePriceMillimes) : '' } : { unit: key })} />
          ))}
        </View>
      </View>
      {counting ? (
        <>
          {item ? (
            <Notice
              tone="info"
              message={
                item.tracking
                  ? 'Changer d’unité demande un nouveau comptage : l’ancienne quantité n’a pas de sens dans la nouvelle unité.'
                  : 'Le stock n’était plus suivi : comptez ce qu’il reste pour reprendre.'
              }
            />
          ) : null}
          <TextField
            label={`Stock disponible aujourd’hui (${unit.many})`}
            value={input.quantity}
            onChangeText={(quantity) => change({ quantity })}
            placeholder={example}
            keyboardType={keyboard}
            maxLength={10}
            error={errors.quantity}
            hint="La quantité que vous avez comptée maintenant."
          />
        </>
      ) : null}
      <TextField
        label={`Stock minimum (${unit.many})`}
        value={input.min}
        onChangeText={(min) => change({ min })}
        placeholder={example}
        keyboardType={keyboard}
        maxLength={10}
        error={errors.min}
        hint="Alerte « Stock faible » à partir de cette quantité. Vide ou 0 : alerte en rupture seulement."
      />
      <TextField
        label={`Quantité déduite par vente (${unit.many})`}
        value={input.perSale}
        onChangeText={(perSale) => change({ perSale })}
        keyboardType={keyboard}
        maxLength={10}
        error={errors.perSale}
        hint={
          unit.whole
            ? '1 si vous vendez à l’unité.'
            : `Ce qu’une unité vendue consomme${input.unit === 'g' ? ' (par exemple 7 g pour un express)' : input.unit === 'kg' ? ' (par exemple 0,007 kg pour un express)' : ''}.`
        }
      />
      {pricing ? (
        <TextField
        label={`Prix d’achat par ${unit.one} (DT, facultatif)`}
        value={input.purchasePrice}
        onChangeText={(purchasePrice) => change({ purchasePrice })}
        placeholder="Ex. : 0.850"
        keyboardType="decimal-pad"
        maxLength={12}
        error={errors.purchasePrice}
        hint="Coût du stock compté aujourd’hui. Sans prix, son coût reste inconnu. Ensuite, chaque achat aura son propre prix."
        />
      ) : null}
      <FormError message={failure} />
      <Button label={item?.tracking ? 'Enregistrer les réglages' : 'Activer le suivi du stock'} icon="checkmark" onPress={submit} loading={saving} fullWidth />
      <Button label="Retour" variant="ghost" onPress={onCancel} disabled={saving} fullWidth />
    </>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
