import { ActivityIndicator, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { colors, spacing } from '@/theme';

import { AppText } from './AppText';
import { Button } from './Button';

type IconName = keyof typeof Ionicons.glyphMap;

export function EmptyState({
  icon = 'cafe-outline',
  title,
  message,
}: {
  icon?: IconName;
  title: string;
  message?: string;
}) {
  return (
    <View style={styles.wrap} accessibilityRole="summary">
      <Ionicons name={icon} size={40} color={colors.textSecondary} />
      <AppText variant="subheading" style={styles.center}>
        {title}
      </AppText>
      {message ? (
        <AppText variant="body" color="textSecondary" style={styles.center}>
          {message}
        </AppText>
      ) : null}
    </View>
  );
}

export function LoadingState({ message = 'Chargement…' }: { message?: string }) {
  return (
    <View style={styles.wrap} accessibilityRole="progressbar" accessibilityLabel={message}>
      <ActivityIndicator size="large" color={colors.primary} />
      <AppText variant="body" color="textSecondary">
        {message}
      </AppText>
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={styles.wrap} accessibilityRole="alert">
      <Ionicons name="alert-circle-outline" size={40} color={colors.danger} />
      <AppText variant="body" style={[styles.center, { color: colors.danger }]}>
        {message}
      </AppText>
      {onRetry ? <Button label="Réessayer" variant="ghost" icon="refresh" onPress={onRetry} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.xl },
  center: { textAlign: 'center' },
});
