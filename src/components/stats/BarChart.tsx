import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';

import { AppText } from '@/components/ui';
import { colors, radius, spacing } from '@/theme';

type Point = { key: string; label: string; title: string };

type BarChartProps<P extends Point> = {
  points: P[];
  /** Value of each bar (integer: millimes or a count). A negative value is drawn under the zero line. */
  valueOf: (point: P) => number;
  formatValue: (value: number) => string;
  /** Text of one bar when its value alone does not say it all (e.g. an unknown cost). */
  textOf?: (point: P) => string;
  color: string;
  /** Spoken name of the chart, e.g. "Chiffre d'affaires par jour". */
  accessibilityLabel: string;
};

const CHART_HEIGHT = 140;
/** Bars share the width while each gets at least this; otherwise they scroll horizontally. */
const MIN_FLEX_BAR_WIDTH = 20;
const SCROLL_BAR_WIDTH = 30;
/** Room needed by one axis label ("22h", "12/12"). */
const LABEL_WIDTH = 34;

/**
 * Simple, dependency-free bar chart built with views: readable on small
 * screens, works in Expo Go and on the web. Tap a bar to read its exact value.
 */
export function BarChart<P extends Point>({ points, valueOf, formatValue, textOf, color, accessibilityLabel }: BarChartProps<P>) {
  const values = useMemo(() => points.map(valueOf), [points, valueOf]);
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  // Both sides of the zero line share one scale.
  const below = min < 0 ? Math.max(12, Math.round((CHART_HEIGHT * -min) / (max - min))) : 0;
  const above = CHART_HEIGHT - below;
  const defaultIndex = max > 0 ? values.lastIndexOf(max) : points.length - 1;
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const found = selectedKey === null ? -1 : points.findIndex((p) => p.key === selectedKey);
  const index = found >= 0 ? found : defaultIndex;
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [width, setWidth] = useState(0);
  const selected = points[index];

  const slot = width > 0 && points.length > 0 ? width / points.length : 0;
  const scroll = slot > 0 && slot < MIN_FLEX_BAR_WIDTH;
  // Label one bar out of `step` so labels never overlap.
  const step = Math.max(1, Math.ceil(LABEL_WIDTH / (scroll ? SCROLL_BAR_WIDTH : slot || LABEL_WIDTH)));

  const textAt = (i: number) => (textOf ? textOf(points[i]) : formatValue(values[i]));

  const bars = points.map((point, i) => {
    const value = values[i];
    const room = value < 0 ? below : above;
    const height = value === 0 ? 0 : Math.min(room, Math.max(3, Math.round((Math.abs(value) / (max - min)) * CHART_HEIGHT)));
    const isSelected = i === index;
    return (
      <Pressable
        key={point.key}
        accessibilityRole="button"
        accessibilityLabel={`${point.title} : ${textAt(i)}`}
        accessibilityState={{ selected: isSelected }}
        onPress={() => setSelectedKey(point.key)}
        style={[styles.column, scroll ? { width: SCROLL_BAR_WIDTH } : styles.flexColumn]}>
        <View style={[styles.barArea, { height: above }]}>
          {value > 0 ? <View style={[styles.bar, { height, backgroundColor: color, opacity: isSelected ? 1 : 0.45 }]} /> : null}
        </View>
        {below > 0 ? (
          <View style={[styles.belowArea, { height: below }]}>
            {value < 0 ? <View style={[styles.bar, styles.negativeBar, { height, opacity: isSelected ? 1 : 0.45 }]} /> : null}
          </View>
        ) : null}
        <AppText
          variant="caption"
          style={[styles.axisLabel, isSelected && styles.axisLabelSelected]}
          color={isSelected ? 'text' : 'textSecondary'}>
          {(i % step === 0 && Math.abs(i - index) * (scroll ? SCROLL_BAR_WIDTH : slot) >= LABEL_WIDTH) || isSelected
            ? point.label
            : ''}
        </AppText>
      </Pressable>
    );
  });

  return (
    <View accessibilityLabel={accessibilityLabel} style={styles.wrap}>
      <View style={styles.readout} accessibilityLiveRegion="polite">
        <AppText variant="caption" color="textSecondary">
          {selected ? selected.title : ''}
        </AppText>
        <AppText variant="subheading">{selected ? textAt(index) : ''}</AppText>
      </View>
      <View style={styles.plot} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <View style={styles.gridTop} />
        <AppText variant="caption" color="textSecondary" style={styles.maxLabel}>
          max {formatValue(max)}
        </AppText>
        {scroll ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.row}
            ref={scrollRef}
            // Most recent bars are on the right: show them first.
            onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}>
            {bars}
          </ScrollView>
        ) : (
          <View style={styles.row}>{bars}</View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  readout: { minHeight: 40 },
  plot: { position: 'relative', paddingTop: spacing.lg },
  gridTop: {
    position: 'absolute',
    top: spacing.lg,
    left: 0,
    right: 0,
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
  },
  maxLabel: { position: 'absolute', top: 0, right: 0, fontSize: 11 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 4 },
  column: { alignItems: 'center', gap: spacing.xs, overflow: 'visible' },
  flexColumn: { flex: 1, minWidth: 0 },
  barArea: {
    width: '100%',
    justifyContent: 'flex-end',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
  bar: { width: '70%', maxWidth: 36, borderTopLeftRadius: radius.sm / 2, borderTopRightRadius: radius.sm / 2 },
  belowArea: { width: '100%', alignItems: 'center', marginTop: -spacing.xs },
  negativeBar: {
    backgroundColor: colors.danger,
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
    borderBottomLeftRadius: radius.sm / 2,
    borderBottomRightRadius: radius.sm / 2,
  },
  // Fixed size, centred under the bar and allowed to overflow its narrow column.
  axisLabel: { fontSize: 11, lineHeight: 16, height: 16, width: LABEL_WIDTH, textAlign: 'center' },
  axisLabelSelected: { fontWeight: '700' },
});
