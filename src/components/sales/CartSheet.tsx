import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button, FormSheet, Notice } from '@/components/ui';
import { formatDateTimeFr } from '@/lib/dates';
import { formatMillimes } from '@/lib/money';
import { cartItemCount, cartLineSubtotal, cartTotal, type Cart } from '@/lib/sales/cart';
import { itemCountLabel } from '@/lib/sales/messages';
import { colors, spacing } from '@/theme';

import { QuantityStepper } from './QuantityStepper';

type CartSheetProps = {
  cart: Cart;
  submitting: boolean;
  /** Error from the last recording attempt (shown on the confirmation step). */
  error: string | null;
  /** French explanation when the sale needs more than the known stock: it cannot be confirmed. */
  shortage: string | null;
  onClose: () => void;
  onChangeQuantity: (productId: string, quantity: number) => void;
  onRemove: (productId: string) => void;
  onClear: () => void;
  onConfirm: () => void;
};

/**
 * The sale being prepared (lines, quantities, subtotals, total), then a
 * confirmation step before anything is recorded.
 */
export function CartSheet({
  cart,
  submitting,
  error,
  shortage,
  onClose,
  onChangeQuantity,
  onRemove,
  onClear,
  onConfirm,
}: CartSheetProps) {
  const [step, setStep] = useState<'cart' | 'confirm'>(error ? 'confirm' : 'cart');
  const [confirmClear, setConfirmClear] = useState(false);
  const total = cartTotal(cart);
  const count = cartItemCount(cart);

  if (step === 'confirm' && cart.length > 0) {
    return (
      <FormSheet visible title="Confirmer la vente" onClose={submitting ? () => undefined : onClose}>
        <AppText color="textSecondary">
          {itemCountLabel(count)} · {formatDateTimeFr(new Date())}
        </AppText>
        <View style={styles.summary}>
          {cart.map((line) => (
            <View key={line.productId} style={styles.summaryRow}>
              <AppText style={styles.flex}>
                {line.quantity} × {line.name}
              </AppText>
              <AppText style={styles.amount}>{formatMillimes(cartLineSubtotal(line))}</AppText>
            </View>
          ))}
        </View>
        <TotalRow total={total} large />
        <Notice tone="danger" message={error ?? shortage} />
        <Button
          label={error ? 'Réessayer l’enregistrement' : 'Confirmer et enregistrer'}
          icon="checkmark-circle"
          onPress={onConfirm}
          loading={submitting}
          disabled={shortage !== null}
          fullWidth
        />
        <Button
          label="Modifier la vente"
          variant="ghost"
          onPress={() => setStep('cart')}
          disabled={submitting}
          fullWidth
        />
      </FormSheet>
    );
  }

  return (
    <FormSheet visible title="Vente en cours" onClose={onClose}>
      {cart.length === 0 ? (
        <AppText color="textSecondary">La vente est vide. Touchez un produit pour l’ajouter.</AppText>
      ) : (
        <>
          {cart.map((line) => (
            <View key={line.productId} style={styles.line}>
              <View style={styles.lineHeader}>
                <View style={styles.flex}>
                  <AppText variant="subheading">{line.name}</AppText>
                  <AppText variant="caption" color="textSecondary">
                    Prix unitaire : {formatMillimes(line.unitPriceMillimes)}
                  </AppText>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Retirer ${line.name} de la vente`}
                  onPress={() => onRemove(line.productId)}
                  hitSlop={8}
                  style={styles.remove}>
                  <Ionicons name="trash-outline" size={22} color={colors.danger} />
                </Pressable>
              </View>
              <View style={styles.lineFooter}>
                <QuantityStepper
                  quantity={line.quantity}
                  productName={line.name}
                  onChange={(q) => onChangeQuantity(line.productId, q)}
                />
                <AppText variant="subheading" style={styles.amount}>
                  {formatMillimes(cartLineSubtotal(line))}
                </AppText>
              </View>
            </View>
          ))}
          <TotalRow total={total} large />
          <Notice tone="danger" message={shortage} />
          <Button
            label="Valider la vente"
            icon="arrow-forward"
            onPress={() => setStep('confirm')}
            disabled={shortage !== null}
            fullWidth
          />
          {confirmClear ? (
            <View style={styles.clearBox}>
              <AppText>Retirer tous les produits de la vente ?</AppText>
              <Button
                label="Vider la vente"
                variant="danger"
                icon="trash"
                onPress={() => {
                  setConfirmClear(false);
                  onClear();
                }}
                fullWidth
              />
              <Button label="Garder la vente" variant="ghost" onPress={() => setConfirmClear(false)} fullWidth />
            </View>
          ) : (
            <Button
              label="Vider la vente"
              variant="ghost"
              icon="trash-outline"
              onPress={() => setConfirmClear(true)}
              fullWidth
            />
          )}
        </>
      )}
    </FormSheet>
  );
}

function TotalRow({ total, large }: { total: number; large?: boolean }) {
  return (
    <View style={styles.totalRow}>
      <AppText variant={large ? 'heading' : 'subheading'}>Total</AppText>
      <AppText variant={large ? 'heading' : 'subheading'} color="primary" style={styles.amount}>
        {formatMillimes(total)}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  amount: { fontVariant: ['tabular-nums'] },
  line: { gap: spacing.sm, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  lineHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  lineFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  remove: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.sm,
  },
  summary: { gap: spacing.sm, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  summaryRow: { flexDirection: 'row', gap: spacing.md },
  clearBox: { gap: spacing.sm },
});
