import { StyleSheet, View } from 'react-native';

import { spacing, type ColorName } from '@/theme';

import { AppText } from './AppText';

/** "Label ……… value" line of a detail or summary. `longValue` keeps room for the label next to a sentence. */
export function DetailRow({ label, value, color, strong = false, longValue = false }: { label: string; value: string; color?: ColorName; strong?: boolean; longValue?: boolean }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={`${label} : ${value}`}>
      <AppText color={strong ? 'text' : 'textSecondary'} style={[styles.label, strong && styles.strong, longValue && styles.room]}>
        {label}
      </AppText>
      <AppText variant="subheading" color={color} style={styles.value}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.md, paddingVertical: spacing.xs },
  label: { flex: 1 },
  room: { minWidth: '40%' },
  strong: { fontWeight: '700' },
  value: { flexShrink: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
});
