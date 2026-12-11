import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button } from '@/components/ui';
import { spacing } from '@/theme';

type DeleteButtonProps = {
  label: string;
  confirmMessage: string;
  onConfirm: () => Promise<void>;
  disabled?: boolean;
};

/** Two-step delete: a first press asks for confirmation (works on web and mobile). */
export function DeleteButton({ label, confirmMessage, onConfirm, disabled = false }: DeleteButtonProps) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!confirming) {
    return (
      <Button
        label={label}
        variant="danger"
        icon="trash-outline"
        onPress={() => setConfirming(true)}
        disabled={disabled}
        fullWidth
      />
    );
  }

  async function confirm() {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <View style={styles.wrap}>
      <AppText>{confirmMessage}</AppText>
      <Button
        label="Confirmer la suppression"
        variant="danger"
        icon="trash"
        onPress={confirm}
        loading={busy}
        fullWidth
      />
      <Button label="Annuler" variant="ghost" onPress={() => setConfirming(false)} disabled={busy} fullWidth />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
});
