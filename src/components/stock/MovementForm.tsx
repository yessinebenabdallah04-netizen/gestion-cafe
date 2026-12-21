import { useState } from 'react';

import { FormError } from '@/components/catalog/FormError';
import { AppText, Button, TextField } from '@/components/ui';
import type { MovementResult } from '@/lib/offline/OfflineProvider';
import { formatQuantity, parseQuantityToMilli, UNITS } from '@/lib/stock/quantity';
import type { StockItem } from '@/lib/stock/stock';
import { REASON_MAX, validateMovement, type ManualMovementType, type MovementValues } from '@/lib/stock/validation';

const TEXTS: Record<ManualMovementType, { intro: string; quantity: string; reason: string; example: string; submit: string }> = {
  entry: {
    intro: 'Ajoute au stock ce que vous venez de recevoir.',
    quantity: 'Quantité reçue',
    reason: 'Note (facultatif)',
    example: 'Ex. : livraison du fournisseur',
    submit: 'Enregistrer l’entrée',
  },
  exit: {
    intro: 'Retire du stock ce qui n’a pas été vendu : casse, perte, consommation interne…',
    quantity: 'Quantité retirée',
    reason: 'Motif',
    example: 'Ex. : bouteille cassée',
    submit: 'Enregistrer la sortie',
  },
  correction: {
    intro: 'Comptez ce qu’il reste réellement : la quantité comptée remplace le stock affiché, et l’écart est gardé dans l’historique.',
    quantity: 'Quantité comptée',
    reason: 'Motif',
    example: 'Ex. : inventaire du mois',
    submit: 'Enregistrer la correction',
  },
};

/** Stock entry, reduction or correction. Works offline (saved on the device, then sent). */
export function MovementForm({
  type,
  item,
  onSubmit,
  onCancel,
}: {
  type: ManualMovementType;
  item: StockItem;
  onSubmit: (values: MovementValues) => Promise<MovementResult>;
  onCancel: () => void;
}) {
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ quantity?: string; reason?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const texts = TEXTS[type];

  const milli = parseQuantityToMilli(quantity, item.unit);
  const after =
    milli === null ? null : type === 'correction' ? milli : item.quantityMilli + (type === 'entry' ? milli : -milli);

  async function submit() {
    if (saving) return;
    const checked = validateMovement({ type, quantity, reason }, item);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    setFailure(null);
    setSaving(true);
    const result = await onSubmit(checked.values);
    setSaving(false);
    if (!result.ok) setFailure(result.message);
  }

  return (
    <>
      <AppText color="textSecondary">{texts.intro}</AppText>
      <TextField
        label={`${texts.quantity} (${UNITS[item.unit].many})`}
        value={quantity}
        onChangeText={(text) => {
          setQuantity(text);
          setErrors((e) => ({ ...e, quantity: undefined }));
        }}
        placeholder={UNITS[item.unit].whole ? 'Ex. : 12' : 'Ex. : 2,5'}
        keyboardType={UNITS[item.unit].whole ? 'number-pad' : 'decimal-pad'}
        maxLength={10}
        error={errors.quantity}
        hint={
          after !== null && after >= 0
            ? `Stock disponible : ${formatQuantity(item.quantityMilli, item.unit)} → ${formatQuantity(after, item.unit)}`
            : `Stock disponible : ${formatQuantity(item.quantityMilli, item.unit)}`
        }
      />
      <TextField
        label={texts.reason}
        value={reason}
        onChangeText={(text) => {
          setReason(text);
          setErrors((e) => ({ ...e, reason: undefined }));
        }}
        placeholder={texts.example}
        maxLength={REASON_MAX}
        error={errors.reason}
      />
      <FormError message={failure} />
      <Button label={texts.submit} icon="checkmark" onPress={submit} loading={saving} fullWidth />
      <Button label="Retour" variant="ghost" onPress={onCancel} disabled={saving} fullWidth />
    </>
  );
}
