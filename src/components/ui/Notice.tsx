import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, radius, spacing } from '@/theme';

import { AppText } from './AppText';

type NoticeProps = {
  tone: 'success' | 'danger' | 'info';
  message: string | null;
  onDismiss?: () => void;
};

const tones = {
  success: { bg: colors.primarySoft, fg: colors.primary, icon: 'checkmark-circle' },
  danger: { bg: colors.dangerSoft, fg: colors.danger, icon: 'alert-circle-outline' },
  info: { bg: colors.primarySoft, fg: colors.textSecondary, icon: 'information-circle-outline' },
} as const;

/** Inline message banner (success, error or information), optionally dismissible. */
export function Notice({ tone, message, onDismiss }: NoticeProps) {
  if (!message) return null;
  const t = tones[tone];
  return (
    <View
      style={[styles.box, { backgroundColor: t.bg }]}
      accessibilityRole={tone === 'info' ? undefined : 'alert'}
      accessibilityLiveRegion="polite">
      <Ionicons name={t.icon} size={22} color={t.fg} />
      <AppText style={[styles.text, { color: t.fg }]}>{message}</AppText>
      {onDismiss ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Fermer le message" onPress={onDismiss} hitSlop={12}>
          <Ionicons name="close" size={20} color={t.fg} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center', borderRadius: radius.md, padding: spacing.md },
  text: { flex: 1, fontWeight: '600' },
});
