import type { ReactNode } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';

import { colors, radius, spacing } from '@/theme';

type CardProps = {
  children: ReactNode;
  tone?: 'default' | 'muted';
  style?: ViewStyle;
};

export function Card({ children, tone = 'default', style }: CardProps) {
  return <View style={[styles.card, tone === 'muted' && styles.muted, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  muted: { backgroundColor: colors.surfaceMuted, borderColor: 'transparent' },
});
