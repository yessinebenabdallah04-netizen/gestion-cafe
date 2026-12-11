import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FormError } from '@/components/catalog/FormError';
import { AppText, Button, Chip, FormSheet, TextField } from '@/components/ui';
import type { BusinessDate } from '@/lib/dates';
import { formatFrDate, lastDays, validateRange, type Period } from '@/lib/stats/periods';
import { spacing } from '@/theme';

type RangeSheetProps = {
  visible: boolean;
  initial: Period;
  today: BusinessDate;
  onClose: () => void;
  onApply: (period: Period) => void;
};

const SHORTCUTS = [
  { days: 7, label: '7 derniers jours' },
  { days: 30, label: '30 derniers jours' },
  { days: 90, label: '90 derniers jours' },
  { days: 365, label: '12 derniers mois' },
];

/** Custom date range: two JJ/MM/AAAA fields (no native date picker needed) and shortcuts. */
export function RangeSheet({ visible, initial, today, onClose, onApply }: RangeSheetProps) {
  return (
    <FormSheet visible={visible} title="Choisir une période" onClose={onClose}>
      {/* Mounted fresh each time the sheet opens, so the fields start from the current period. */}
      {visible ? <RangeForm initial={initial} today={today} onApply={onApply} onClose={onClose} /> : null}
    </FormSheet>
  );
}

function RangeForm({ initial, today, onApply, onClose }: Omit<RangeSheetProps, 'visible'>) {
  const [fromText, setFromText] = useState(formatFrDate(initial.from));
  const [toText, setToText] = useState(formatFrDate(initial.to));
  const [error, setError] = useState<string | null>(null);

  const apply = () => {
    const result = validateRange(fromText, toText, today);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onApply(result.period);
  };

  return (
    <View style={styles.form}>
      <AppText variant="caption" color="textSecondary">
        Raccourcis
      </AppText>
      <View style={styles.chips}>
        {SHORTCUTS.map(({ days, label }) => (
          <Chip key={days} label={label} onPress={() => onApply(lastDays(days, today))} />
        ))}
      </View>
      <TextField
        label="Du"
        value={fromText}
        onChangeText={(t) => {
          setFromText(t);
          setError(null);
        }}
        placeholder="JJ/MM/AAAA"
        keyboardType="numbers-and-punctuation"
        maxLength={10}
        autoCorrect={false}
      />
      <TextField
        label="Au"
        value={toText}
        onChangeText={(t) => {
          setToText(t);
          setError(null);
        }}
        placeholder="JJ/MM/AAAA"
        keyboardType="numbers-and-punctuation"
        maxLength={10}
        autoCorrect={false}
        hint="366 jours au maximum, jusqu’à aujourd’hui."
        onSubmitEditing={apply}
      />
      <FormError message={error} />
      <Button label="Afficher cette période" icon="checkmark" onPress={apply} fullWidth />
      <Button label="Annuler" variant="ghost" onPress={onClose} fullWidth />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
