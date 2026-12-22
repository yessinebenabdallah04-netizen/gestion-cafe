import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Chip } from '@/components/ui';
import type { BusinessDate } from '@/lib/dates';
import {
  canGoNext,
  isCurrent,
  PERIOD_KINDS,
  periodRangeLabel,
  periodTitle,
  type Period,
  type PeriodKind,
} from '@/lib/stats/periods';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '@/theme';

type PeriodSelectorProps = {
  period: Period;
  today: BusinessDate;
  onKind: (kind: PeriodKind) => void;
  onShift: (direction: -1 | 1) => void;
  onPickRange: () => void;
};

/** Aujourd'hui / Cette semaine / Ce mois / Période personnalisée chips, then ‹ title › to move through periods. */
export function PeriodSelector({ period, today, onKind, onShift, onPickRange }: PeriodSelectorProps) {
  const nextAllowed = canGoNext(period, today);
  return (
    <View style={styles.wrap}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {PERIOD_KINDS.map(({ kind, label }) => (
          <Chip key={kind} label={label} selected={period.kind === kind && (kind === 'custom' || isCurrent(period, today))} onPress={() => onKind(kind)} />
        ))}
      </ScrollView>
      <View style={styles.nav}>
        <ArrowButton icon="chevron-back" label="Période précédente" onPress={() => onShift(-1)} />
        <Pressable
          style={styles.title}
          accessibilityRole={period.kind === 'custom' ? 'button' : 'text'}
          accessibilityHint={period.kind === 'custom' ? 'Choisir les dates' : undefined}
          disabled={period.kind !== 'custom'}
          onPress={onPickRange}>
          <AppText variant="subheading" numberOfLines={1} style={styles.center}>
            {periodTitle(period, today)}
          </AppText>
          <AppText variant="caption" color="textSecondary" numberOfLines={2} style={styles.center}>
            {periodRangeLabel(period, today)}
          </AppText>
          {period.kind === 'custom' ? (
            <AppText variant="caption" color="primary" style={[styles.center, styles.link]}>
              Modifier les dates
            </AppText>
          ) : null}
        </Pressable>
        <ArrowButton
          icon="chevron-forward"
          label="Période suivante"
          disabled={!nextAllowed}
          onPress={() => onShift(1)}
        />
      </View>
    </View>
  );
}

function ArrowButton({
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
  wrap: { gap: spacing.md },
  chips: { gap: spacing.sm },
  nav: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flex: 1, minWidth: 0, alignItems: 'center' },
  center: { textAlign: 'center' },
  link: { fontWeight: '600' },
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
