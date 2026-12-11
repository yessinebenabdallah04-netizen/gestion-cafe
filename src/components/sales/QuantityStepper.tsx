import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { MAX_QUANTITY, parseQuantity } from '@/lib/sales/cart';
import { colors, radius, spacing, typography } from '@/theme';

type QuantityStepperProps = {
  quantity: number;
  productName: string;
  onChange: (quantity: number) => void;
};

/** − / quantity / + control. The quantity can also be typed (1 to 999). */
export function QuantityStepper({ quantity, productName, onChange }: QuantityStepperProps) {
  // While the field is being edited it shows the typed text; otherwise the quantity.
  const [draft, setDraft] = useState<string | null>(null);

  function commit() {
    if (draft !== null) {
      const parsed = parseQuantity(draft);
      if (parsed !== null && parsed !== quantity) onChange(parsed);
    }
    setDraft(null);
  }

  return (
    <View style={styles.row}>
      <StepButton
        icon="remove"
        label={`Diminuer la quantité de ${productName}`}
        disabled={quantity <= 1}
        onPress={() => onChange(quantity - 1)}
      />
      <TextInput
        accessibilityLabel={`Quantité de ${productName}`}
        value={draft ?? String(quantity)}
        onFocus={() => setDraft(String(quantity))}
        onChangeText={(text) => setDraft(text.replace(/[^0-9]/g, '').slice(0, 3))}
        onBlur={commit}
        onSubmitEditing={commit}
        keyboardType="number-pad"
        inputMode="numeric"
        selectTextOnFocus
        maxLength={3}
        style={styles.input}
      />
      <StepButton
        icon="add"
        label={`Augmenter la quantité de ${productName}`}
        disabled={quantity >= MAX_QUANTITY}
        onPress={() => onChange(quantity + 1)}
      />
    </View>
  );
}

function StepButton({
  icon,
  label,
  disabled,
  onPress,
}: {
  icon: 'add' | 'remove';
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.step, disabled && styles.disabled, pressed && styles.pressed]}>
      <Ionicons name={icon} size={22} color={colors.primary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  step: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    ...typography.subheading,
    width: 56,
    height: 44,
    textAlign: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  disabled: { opacity: 0.35 },
  pressed: { opacity: 0.7 },
});
