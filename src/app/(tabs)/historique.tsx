import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { SaleDetailSheet } from '@/components/sales/SaleDetailSheet';
import { AppText, Button, Card, EmptyState, ErrorState, LoadingState, Notice, Screen } from '@/components/ui';
import { formatMillimes } from '@/lib/money';
import { formatSaleTime, formatSaleDay, groupSalesByDay, itemCountLabel } from '@/lib/sales/messages';
import { useSales } from '@/lib/sales/useSales';
import { colors, radius, spacing } from '@/theme';
import type { Sale } from '@/types/models';

export default function HistoryScreen() {
  const history = useSales();
  const [selected, setSelected] = useState<Sale | null>(null);

  // New sales appear when the owner comes back to this tab.
  const { refresh } = history;
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  const days = useMemo(() => groupSalesByDay(history.sales), [history.sales]);

  if (history.loading && history.sales.length === 0) {
    return (
      <Screen title="Historique" subtitle="Toutes les ventes">
        <LoadingState message="Chargement des ventes…" />
      </Screen>
    );
  }
  if (history.loadError && history.sales.length === 0) {
    return (
      <Screen title="Historique" subtitle="Toutes les ventes">
        <ErrorState message={history.loadError} onRetry={history.reload} />
      </Screen>
    );
  }

  return (
    <Screen title="Historique" subtitle="Toutes les ventes, les plus récentes d’abord">
      <Button label="Actualiser" variant="ghost" icon="refresh" onPress={history.reload} />

      {days.length === 0 ? (
        <EmptyState
          icon="time-outline"
          title="Aucune vente enregistrée"
          message="Les ventes validées dans l’onglet Vente apparaîtront ici."
        />
      ) : (
        days.map((day) => (
          <View key={day.date} style={styles.day}>
            <View style={styles.dayHeader}>
              <AppText variant="subheading">{formatSaleDay(day.date)}</AppText>
              <AppText variant="caption" color="textSecondary">
                {day.validatedCount} vente{day.validatedCount > 1 ? 's' : ''} · {formatMillimes(day.revenueMillimes)}
                {day.cancelledCount > 0
                  ? ` · ${day.cancelledCount} annulée${day.cancelledCount > 1 ? 's' : ''} (non comptée${day.cancelledCount > 1 ? 's' : ''})`
                  : ''}
              </AppText>
            </View>
            <Card style={styles.list}>
              {day.sales.map((sale, i) => (
                <SaleRow key={sale.id} sale={sale} first={i === 0} onPress={() => setSelected(sale)} />
              ))}
            </Card>
          </View>
        ))
      )}

      <Notice tone="danger" message={history.moreError} />
      {history.hasMore ? (
        <Button
          label="Afficher plus de ventes"
          variant="secondary"
          icon="chevron-down"
          onPress={history.loadMore}
          loading={history.loadingMore}
          fullWidth
        />
      ) : null}

      {selected ? (
        <SaleDetailSheet
          key={selected.id}
          sale={selected}
          onClose={() => setSelected(null)}
          onCancelled={(sale) => {
            history.replaceSale(sale);
            setSelected(sale);
          }}
        />
      ) : null}
    </Screen>
  );
}

function SaleRow({ sale, first, onPress }: { sale: Sale; first: boolean; onPress: () => void }) {
  const cancelled = sale.status === 'cancelled';
  const time = formatSaleTime(sale.sold_at);
  const total = formatMillimes(sale.total_millimes);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Vente n° ${sale.sale_number}, ${time}, ${itemCountLabel(sale.item_count)}, ${total}${
        cancelled ? ', annulée' : ''
      }. Voir le détail`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, !first && styles.rowBorder, pressed && styles.pressed]}>
      <View style={styles.time}>
        <AppText variant="subheading">{time}</AppText>
      </View>
      <View style={styles.flex}>
        <AppText variant="subheading" color={cancelled ? 'textSecondary' : 'text'}>
          Vente n° {sale.sale_number}
        </AppText>
        <View style={styles.subtitle}>
          <AppText variant="caption" color="textSecondary">
            {itemCountLabel(sale.item_count)}
          </AppText>
          {cancelled ? (
            <View style={styles.badge}>
              <AppText variant="caption" style={styles.badgeText}>
                Annulée
              </AppText>
            </View>
          ) : null}
        </View>
      </View>
      <AppText
        variant="subheading"
        color={cancelled ? 'textSecondary' : 'primary'}
        style={[styles.amount, cancelled && styles.struck]}>
        {total}
      </AppText>
      <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  day: { gap: spacing.sm },
  dayHeader: { gap: 2 },
  list: { padding: 0, gap: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 64,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { opacity: 0.7 },
  time: { minWidth: 48 },
  subtitle: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  badge: { backgroundColor: colors.dangerSoft, borderRadius: radius.pill, paddingHorizontal: spacing.sm },
  badgeText: { color: colors.danger, fontWeight: '700' },
  amount: { fontVariant: ['tabular-nums'] },
  struck: { textDecorationLine: 'line-through' },
});
