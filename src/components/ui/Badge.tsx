import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { colors, radius, spacing } from '@/theme';

import { AppText } from './AppText';

const TONES = {
  good: { bg: colors.brandSoft, fg: colors.brand },
  neutral: { bg: colors.surfaceMuted, fg: colors.textSecondary },
  danger: { bg: colors.dangerSoft, fg: colors.danger },
} as const;

/** Small state label: always a text, with an icon, never colour alone. */
export function Badge({ label, icon, tone }: { label: string; icon: keyof typeof Ionicons.glyphMap; tone: keyof typeof TONES }) {
  const look = TONES[tone];
  return (
    <View style={[styles.badge, { backgroundColor: look.bg }]}>
      <Ionicons name={icon} size={14} color={look.fg} />
      <AppText variant="caption" style={[styles.text, { color: look.fg }]}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  text: { fontWeight: '700' },
});
