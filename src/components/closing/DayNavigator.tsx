import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { addDays, formatBusinessDateFr, type BusinessDate } from '@/lib/dates';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '@/theme';

export function dayTitle(date: BusinessDate, today: BusinessDate): string {
  if (date === today) return 'Aujourd’hui';
  if (date === addDays(today, -1)) return 'Hier';
  const text = formatBusinessDateFr(date);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** ‹ day › — never goes past today (Africa/Tunis). */
export function DayNavigator({
  date,
  today,
  onChange,
}: {
  date: BusinessDate;
  today: BusinessDate;
  onChange: (date: BusinessDate) => void;
}) {
  const nextDisabled = date >= today;
  const title = dayTitle(date, today);
  const full = formatBusinessDateFr(date);
  return (
    <View style={styles.nav}>
      <Arrow icon="chevron-back" label="Jour précédent" onPress={() => onChange(addDays(date, -1))} />
      <View style={styles.title} accessible accessibilityLabel={`Journée du ${full}`}>
        <AppText variant="subheading" style={styles.center}>
          {title}
        </AppText>
        {title !== full ? (
          <AppText variant="caption" color="textSecondary" style={styles.center}>
            {full}
          </AppText>
        ) : null}
      </View>
      <Arrow
        icon="chevron-forward"
        label="Jour suivant"
        disabled={nextDisabled}
        onPress={() => onChange(addDays(date, 1))}
      />
    </View>
  );
}

function Arrow({
  icon,
  label,
  disabled = false,
  onPress,
}: {
  icon: 'chevron-back' | 'chevron-forward';
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.arrow, disabled && styles.arrowDisabled, pressed && styles.pressed]}>
      <Ionicons name={icon} size={22} color={disabled ? colors.textMuted : colors.primary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  nav: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flex: 1, minWidth: 0, alignItems: 'center' },
  center: { textAlign: 'center' },
  arrow: {
    width: MIN_TOUCH_SIZE,
    height: MIN_TOUCH_SIZE,
    borderRadius: radius.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowDisabled: { backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  pressed: { opacity: 0.8 },
});
