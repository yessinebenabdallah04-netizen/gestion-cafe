import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button, Card, EmptyState, ErrorState, LoadingState, Notice, Screen } from '@/components/ui';
import type { ClosingListItem } from '@/lib/closing/closing';
import { formatStamp } from '@/lib/closing/pdf';
import { useClosings } from '@/lib/closing/useClosings';
import { formatBusinessDateFr } from '@/lib/dates';
import { formatMillimes } from '@/lib/money';
import { useFocusRefresh } from '@/lib/stats/useFocusRefresh';
import { colors, MIN_TOUCH_SIZE, spacing } from '@/theme';

function capitalizeFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Every closed day, newest first. Each opens its stored report. */
export default function ClosingHistoryScreen() {
  const { closings, loading, loadError, hasMore, loadingMore, moreError, reload, refresh, loadMore } = useClosings();
  useFocusRefresh(refresh);

  if (loading) {
    return (
      <Screen>
        <LoadingState message="Chargement des clôtures…" />
      </Screen>
    );
  }
  if (loadError) {
    return (
      <Screen>
        <ErrorState message={loadError} onRetry={reload} />
      </Screen>
    );
  }
  return (
    <Screen>
      {closings.length === 0 ? (
        <Card>
          <EmptyState
            icon="lock-closed-outline"
            title="Aucune clôture"
            message="Les journées clôturées apparaîtront ici, avec leur rapport PDF."
          />
          <Button label="Clôturer une journée" icon="lock-closed-outline" onPress={() => router.back()} fullWidth />
        </Card>
      ) : (
        <Card>
          {closings.map((c, i) => (
            <ClosingRow key={c.id} closing={c} first={i === 0} />
          ))}
        </Card>
      )}
      <Notice tone="danger" message={moreError} />
      {hasMore ? (
        <Button
          label="Afficher plus"
          variant="secondary"
          onPress={loadMore}
          loading={loadingMore}
          disabled={loadingMore}
          fullWidth
        />
      ) : null}
    </Screen>
  );
}

function ClosingRow({ closing, first }: { closing: ClosingListItem; first: boolean }) {
  const day = capitalizeFirst(formatBusinessDateFr(closing.date));
  const sales = `${closing.sales} vente${closing.sales > 1 ? 's' : ''}`;
  const cancelled = closing.cancelled ? ` · ${closing.cancelled} annulée${closing.cancelled > 1 ? 's' : ''}` : '';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${day}, ${formatMillimes(closing.revenue)}, ${sales}${cancelled}. Ouvrir la clôture`}
      onPress={() => router.push({ pathname: '/clotures/[date]', params: { date: closing.date } })}
      style={({ pressed }) => [styles.row, !first && styles.separator, pressed && styles.pressed]}>
      <View style={styles.main}>
        <AppText variant="subheading">{day}</AppText>
        <AppText variant="caption" color="textSecondary">
          {sales}
          {cancelled} · clôturée le {formatStamp(new Date(closing.closedAt))}
        </AppText>
      </View>
      <AppText variant="subheading">{formatMillimes(closing.revenue)}</AppText>
      <Ionicons name="chevron-forward" size={20} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MIN_TOUCH_SIZE,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  separator: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  main: { flex: 1, minWidth: 0, gap: 2 },
  pressed: { opacity: 0.7 },
});
