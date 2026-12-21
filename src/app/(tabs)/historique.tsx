import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { LocalSaleList } from '@/components/offline/LocalSaleList';
import { LocalSaleSheet } from '@/components/offline/LocalSaleSheet';
import { SyncStatusBar } from '@/components/offline/SyncStatusBar';
import { HistoryFilterSheet } from '@/components/sales/HistoryFilterSheet';
import { HistorySummaryCard } from '@/components/sales/HistorySummaryCard';
import { SaleDetailSheet } from '@/components/sales/SaleDetailSheet';
import { AppText, Button, Card, EmptyState, ErrorState, LoadingState, Notice, Screen } from '@/components/ui';
import { toBusinessDate } from '@/lib/dates';
import { formatMillimes } from '@/lib/money';
import { useOffline } from '@/lib/offline/OfflineProvider';
import type { LocalSale } from '@/lib/offline/store';
import * as api from '@/lib/sales/api';
import {
  activeFilterCount,
  activeFilters,
  DEFAULT_FILTERS,
  emptyResultMessage,
  isDefaultFilters,
  paramsKey,
  paramsFromKey,
  parseSaleNumber,
  removeFilter,
  toParams,
  type HistoryFilters,
  type HistorySummary,
} from '@/lib/sales/filters';
import { formatSaleTime, formatSaleDay, groupSalesByDay, itemCountLabel, saleErrorMessage } from '@/lib/sales/messages';
import { useSales } from '@/lib/sales/useSales';
import { useFocusRefresh } from '@/lib/stats/useFocusRefresh';
import { colors, MIN_TOUCH_SIZE, radius, spacing, typography } from '@/theme';
import type { Sale } from '@/types/models';

export default function HistoryScreen() {
  const [filters, setFilters] = useState<HistoryFilters>(DEFAULT_FILTERS);
  const [today, setToday] = useState(() => toBusinessDate());
  const key = useMemo(() => paramsKey(toParams(filters, today)), [filters, today]);
  const history = useSales(key);
  const summary = useHistorySummary(key);
  const [selected, setSelected] = useState<Sale | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [searchError, setSearchError] = useState<string | null>(null);
  const offline = useOffline();
  const [selectedLocal, setSelectedLocal] = useState<LocalSale | null>(null);

  // New sales (and a new day after midnight) appear when the owner comes back to this tab.
  const { refresh } = history;
  const refreshSummary = summary.refresh;
  useFocusRefresh(
    useCallback(() => {
      setToday(toBusinessDate());
      refresh();
      refreshSummary();
    }, [refresh, refreshSummary]),
  );

  const days = useMemo(() => groupSalesByDay(history.sales), [history.sales]);
  // Sales made on this device and not yet confirmed by the server (pending or refused).
  // A sale already in the server list is shown there only (no duplicate).
  const unsynced = useMemo(() => {
    const onServer = new Set(history.sales.map((s) => s.id));
    return offline.localSales.filter((s) => s.status !== 'synced' && !onServer.has(s.id));
  }, [offline.localSales, history.sales]);
  const chips = activeFilters(filters, today);
  const filtered = !isDefaultFilters(filters);

  // The search runs only when the owner submits it (keyboard key or button), never on each keystroke.
  function submitSearch() {
    const parsed = parseSaleNumber(searchText);
    if (!parsed.ok) {
      setSearchError(parsed.error);
      return;
    }
    setSearchError(null);
    if (parsed.value !== filters.saleNumber) setFilters({ ...filters, saleNumber: parsed.value });
  }

  function clearSearch() {
    setSearchText('');
    setSearchError(null);
    if (filters.saleNumber !== null) setFilters({ ...filters, saleNumber: null });
  }

  function resetFilters() {
    setSearchText('');
    setSearchError(null);
    setSheetOpen(false);
    setFilters(DEFAULT_FILTERS);
  }

  function reloadAll() {
    setToday(toBusinessDate());
    history.reload();
    summary.reload();
  }

  const empty = emptyResultMessage(filters);
  const count = activeFilterCount(filters);

  return (
    <Screen title="Historique" subtitle="Toutes les ventes, les plus récentes d’abord">
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={18} color={colors.textSecondary} />
          <TextInput
            value={searchText}
            onChangeText={(t) => {
              setSearchText(t);
              setSearchError(null);
              if (t.trim() === '' && filters.saleNumber !== null) setFilters({ ...filters, saleNumber: null });
            }}
            onSubmitEditing={submitSearch}
            placeholder="N° de vente"
            placeholderTextColor={colors.textMuted}
            keyboardType="number-pad"
            returnKeyType="search"
            maxLength={12}
            accessibilityLabel="Rechercher par numéro de vente"
            style={styles.searchInput}
          />
          {searchText ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Effacer la recherche" onPress={clearSearch} hitSlop={8}>
              <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
            </Pressable>
          ) : null}
        </View>
        <Button label="Rechercher" variant="secondary" onPress={submitSearch} />
      </View>
      {searchError ? (
        <AppText variant="caption" color="danger" accessibilityRole="alert">
          {searchError}
        </AppText>
      ) : null}

      <View style={styles.toolbar}>
        <Button
          label={count > 0 ? `Filtres (${count})` : 'Filtres'}
          variant={count > 0 ? 'primary' : 'secondary'}
          icon="options-outline"
          onPress={() => setSheetOpen(true)}
        />
        <Button label="Actualiser" variant="ghost" icon="refresh" onPress={reloadAll} />
      </View>

      {filtered ? (
        <View style={styles.active}>
          <View style={styles.chips}>
            {chips.map((chip) => (
              <Pressable
                key={chip.key}
                accessibilityRole="button"
                accessibilityLabel={`Retirer le filtre ${chip.label}`}
                onPress={() => {
                  if (chip.key === 'saleNumber') setSearchText('');
                  setFilters(removeFilter(filters, chip.key));
                }}
                style={({ pressed }) => [styles.activeChip, pressed && styles.pressed]}>
                <AppText variant="caption" style={styles.activeChipText}>
                  {chip.label}
                </AppText>
                <Ionicons name="close" size={14} color={colors.primary} />
              </Pressable>
            ))}
          </View>
          <Button label="Réinitialiser les filtres" variant="ghost" icon="refresh" onPress={resetFilters} />
        </View>
      ) : null}

      <SyncStatusBar onlyWhenNeeded />

      {unsynced.length > 0 ? (
        filtered ? (
          <AppText variant="caption" color="textSecondary">
            {unsynced.length > 1
              ? `${unsynced.length} ventes enregistrées sur cet appareil ne sont pas encore sur le serveur : elles ne sont ni filtrées ni comptées ici.`
              : '1 vente enregistrée sur cet appareil n’est pas encore sur le serveur : elle n’est ni filtrée ni comptée ici.'}
          </AppText>
        ) : (
          <View style={styles.day}>
            <View style={styles.dayHeader}>
              <AppText variant="subheading">Sur cet appareil — non synchronisées</AppText>
              <AppText variant="caption" color="textSecondary">
                Pas encore confirmées par le serveur : non comptées dans le résumé ci-dessous.
              </AppText>
            </View>
            <LocalSaleList sales={unsynced} onOpen={setSelectedLocal} />
          </View>
        )
      ) : null}

      <HistorySummaryCard
        summary={summary.data}
        error={summary.error}
        product={filters.product}
        onRetry={summary.reload}
      />

      {history.loading ? (
        <LoadingState message="Chargement des ventes…" />
      ) : history.loadError ? (
        <ErrorState message={history.loadError} onRetry={history.reload} />
      ) : days.length === 0 ? (
        <View style={styles.emptyBlock}>
          <EmptyState icon={filtered ? 'search-outline' : 'time-outline'} title={empty.title} message={empty.message} />
          {filtered ? (
            <Button label="Réinitialiser les filtres" variant="secondary" icon="refresh" onPress={resetFilters} fullWidth />
          ) : null}
        </View>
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
                {history.hasMore ? ' · affichées' : ''}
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

      <HistoryFilterSheet
        visible={sheetOpen}
        filters={filters}
        today={today}
        onClose={() => setSheetOpen(false)}
        onApply={(next) => {
          setSheetOpen(false);
          setFilters(next);
        }}
        onReset={resetFilters}
      />

      {selectedLocal ? (
        <LocalSaleSheet
          key={selectedLocal.id}
          sale={offline.localSales.find((s) => s.id === selectedLocal.id) ?? selectedLocal}
          onClose={() => setSelectedLocal(null)}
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
            summary.refresh();
            void offline.refreshStock(); // the cancelled quantities are back in stock
          }}
        />
      ) : null}
    </Screen>
  );
}

/** Summary of every sale matching the filters; answers for an older filter are ignored. */
function useHistorySummary(key: string) {
  const [state, setState] = useState<{ key: string; data: HistorySummary | null; error: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api.fetchHistorySummary(paramsFromKey(key)).then(
      (data) => {
        if (active) setState({ key, data, error: null });
      },
      (error: unknown) => {
        if (active) setState({ key, data: null, error: saleErrorMessage(error, 'load') });
      },
    );
    return () => {
      active = false;
    };
  }, [key, attempt]);

  const reload = useCallback(() => {
    setState(null);
    setAttempt((n) => n + 1);
  }, []);
  // Quiet: keeps the figures on screen until the new ones arrive.
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);

  const current = state && state.key === key ? state : null;
  return { data: current?.data ?? null, error: current?.error ?? null, reload, refresh };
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
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  searchInput: { flex: 1, ...typography.body, color: colors.text, paddingVertical: spacing.sm },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  active: { gap: spacing.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  activeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 32,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.primarySoft,
  },
  activeChipText: { color: colors.primary, fontWeight: '700' },
  emptyBlock: { gap: spacing.md },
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
