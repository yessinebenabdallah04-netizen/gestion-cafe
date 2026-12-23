import { StyleSheet, View } from 'react-native';

import { spacing, type ColorName } from '@/theme';

import { AppText } from './AppText';

/** "Label ……… value" line of a detail or summary. */
export function DetailRow({ label, value, color, strong = false }: { label: string; value: string; color?: ColorName; strong?: boolean }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={`${label} : ${value}`}>
      <AppText color={strong ? 'text' : 'textSecondary'} style={[styles.label, strong && styles.strong]}>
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
  strong: { fontWeight: '700' },
  value: { flexShrink: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
});
