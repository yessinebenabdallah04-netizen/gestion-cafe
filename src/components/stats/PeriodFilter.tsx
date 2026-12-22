import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Chip } from '@/components/ui';
import type { BusinessDate } from '@/lib/dates';
import { periodContaining, periodTitle, type Period } from '@/lib/stats/periods';
import { spacing } from '@/theme';

import { RangeSheet } from './RangeSheet';

const KINDS = [
  { kind: 'day', label: 'Aujourd’hui' },
  { kind: 'week', label: 'Cette semaine' },
  { kind: 'month', label: 'Ce mois' },
] as const;

/** Period of a list: everything (null), a current period, or two dates. */
export function PeriodFilter({ period, today, onChange }: { period: Period | null; today: BusinessDate; onChange: (period: Period | null) => void }) {
  const [rangeOpen, setRangeOpen] = useState(false);
  return (
    <>
      <View style={styles.chips}>
        <Chip label="Toutes les dates" selected={period === null} onPress={() => onChange(null)} />
        {KINDS.map(({ kind, label }) => (
          <Chip key={kind} label={label} selected={period?.kind === kind} onPress={() => onChange(periodContaining(kind, today, today))} />
        ))}
        <Chip
          label={period?.kind === 'custom' ? periodTitle(period, today) : 'Période personnalisée'}
          selected={period?.kind === 'custom'}
          onPress={() => setRangeOpen(true)}
        />
      </View>
      <RangeSheet
        visible={rangeOpen}
        initial={period ?? periodContaining('month', today, today)}
        today={today}
        onClose={() => setRangeOpen(false)}
        onApply={(p) => {
          setRangeOpen(false);
          onChange(p);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({ chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm } });
