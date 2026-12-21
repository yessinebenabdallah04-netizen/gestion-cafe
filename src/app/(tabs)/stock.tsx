import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { SyncStatusBar } from '@/components/offline/SyncStatusBar';
import { LocalMovementList, MovementList } from '@/components/stock/MovementList';
import { StockBadge } from '@/components/stock/StockBadge';
import { StockSheet } from '@/components/stock/StockSheet';
import { AppText, Button, Card, Chip, EmptyState, ErrorState, Notice, Screen } from '@/components/ui';
import { useCatalog } from '@/lib/catalog/useCatalog';
import { useKeyedData } from '@/lib/closing/useKeyedData';
import { addDays, formatDateTimeFr, toBusinessDate } from '@/lib/dates';
import { formatMillimes } from '@/lib/money';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { useFocusRefresh } from '@/lib/stats/useFocusRefresh';
import { fetchConsumption, fetchMovements } from '@/lib/stock/api';
import { STOCK_MESSAGES, stockErrorMessage } from '@/lib/stock/messages';
import { formatQuantity } from '@/lib/stock/quantity';
import { needsAttention, summarizeStock, type StockItem } from '@/lib/stock/stock';
import { colors, radius, spacing } from '@/theme';

const PERIODS = [
  { days: 1, label: 'Aujourd’hui' },
  { days: 7, label: '7 jours' },
  { days: 30, label: '30 jours' },
] as const;
const RECENT_MOVEMENTS = 5;

type Selected = { id: string; name: string };

const loadRecent = () => fetchMovements(null, null, RECENT_MOVEMENTS);
/** key = "2026-12-15|2026-12-21" */
const loadConsumption = (key: string) => {
  const [from, to] = key.split('|');
  return fetchConsumption(from, to);
};

export default function StockScreen() {
  const offline = useOffline();
  const { stock, refreshStock } = offline;
  const catalog = useCatalog();
  const [selected, setSelected] = useState<Selected | null>(null);
  const [days, setDays] = useState<number>(7);
  const today = toBusinessDate();
  const consumption = useKeyedData(`${addDays(today, 1 - days)}|${today}`, loadConsumption, stockErrorMessage);
  const recent = useKeyedData('recent', loadRecent, stockErrorMessage);

  const refreshCatalog = catalog.refresh;
  const refreshConsumption = consumption.refresh;
  const refreshRecent = recent.refresh;
  const refreshAll = useCallback(() => {
    void refreshStock();
    refreshCatalog();
    refreshConsumption();
    refreshRecent();
  }, [refreshStock, refreshCatalog, refreshConsumption, refreshRecent]);
  useFocusRefresh(refreshAll);

  const summary = useMemo(() => summarizeStock(stock.items), [stock.items]);
  const alerts = useMemo(() => needsAttention(stock.items), [stock.items]);
  const others = useMemo(
    () => stock.items.filter((i) => i.tracking && !alerts.includes(i)).sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    [stock.items, alerts],
  );
  const untracked = useMemo(() => {
    const tracked = new Set(stock.items.filter((i) => i.tracking).map((i) => i.productId));
    return catalog.products.filter((p) => p.is_active && !tracked.has(p.id));
  }, [stock.items, catalog.products]);
  const waiting = offline.localMovements.filter((m) => m.status !== 'synced');
  const open = (i: StockItem) => setSelected({ id: i.productId, name: i.name });

  if (stock.updatedAt === null && stock.error) {
    return (
      <Screen title="Gestion du stock">
        <ErrorState message={stock.error} onRetry={refreshAll} />
      </Screen>
    );
  }

  return (
    <Screen
      title="Gestion du stock"
      subtitle="Quantités, alertes et mouvements"
      onRefresh={refreshAll}
      refreshing={recent.refreshing}>
      <SyncStatusBar onlyWhenNeeded />
      {stock.updatedAt !== null && (!offline.online || stock.error) ? (
        <Notice
          tone="info"
          message={`${offline.online ? (stock.error ?? '') : 'Hors ligne.'} Dernier stock reçu du serveur : ${formatDateTimeFr(new Date(stock.updatedAt))}, opérations de cet appareil comprises.`}
        />
      ) : null}

      <View style={styles.hero}>
        <AppText variant="caption" style={styles.heroLabel}>
          Valeur estimée du stock
        </AppText>
        <AppText variant="amount" style={styles.heroValue}>
          {formatMillimes(summary.valueMillimes)}
        </AppText>
        <AppText variant="caption" style={styles.heroLabel}>
          {STOCK_MESSAGES.estimatedValue}
          {summary.withoutPrice > 0
            ? ` ${summary.withoutPrice} produit${summary.withoutPrice > 1 ? 's' : ''} sans prix d’achat, non compté${summary.withoutPrice > 1 ? 's' : ''}.`
            : ''}
        </AppText>
        <View style={styles.figures}>
          <Figure label="Produits suivis" value={summary.tracked} />
          <Figure label="Stock faible" value={summary.low} />
          <Figure label="Rupture" value={summary.out} />
        </View>
      </View>

      {waiting.length > 0 ? (
        <Section title="Mouvements non synchronisés">
          <LocalMovementList movements={waiting} onDismiss={(id) => void offline.dismissMovement(id)} />
        </Section>
      ) : null}

      <Section title="Produits à surveiller">
        {alerts.length > 0 ? (
          <StockList items={alerts} onOpen={open} />
        ) : (
          <Card>
            <EmptyState
              icon={summary.tracked > 0 ? 'checkmark-circle-outline' : 'cube-outline'}
              title={summary.tracked > 0 ? 'Aucun produit à surveiller' : 'Aucun produit suivi'}
              message={
                summary.tracked > 0
                  ? 'Tous les produits suivis sont au-dessus de leur stock minimum.'
                  : 'Choisissez un produit ci-dessous et saisissez la quantité comptée pour activer son suivi.'
              }
            />
          </Card>
        )}
      </Section>

      {others.length > 0 ? (
        <Section title="Stock disponible">
          <StockList items={others} onOpen={open} />
        </Section>
      ) : null}

      {untracked.length > 0 ? (
        <Section title="Produits sans suivi" note="Vendus sans limite de stock. Touchez un produit pour activer son suivi.">
          <Card style={styles.list}>
            {untracked.map((p, i) => (
              <Pressable
                key={p.id}
                accessibilityRole="button"
                accessibilityLabel={`${p.name}, stock non suivi. Activer`}
                onPress={() => setSelected({ id: p.id, name: p.name })}
                style={({ pressed }) => [styles.row, i > 0 && styles.border, pressed && styles.pressed]}>
                <AppText style={styles.flex}>{p.name}</AppText>
                <Ionicons name="add-circle-outline" size={22} color={colors.primary} />
              </Pressable>
            ))}
          </Card>
        </Section>
      ) : null}

      <Section title="Consommation par les ventes" note="Quantités déduites par les ventes validées. Les ventes annulées ne comptent pas.">
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {PERIODS.map((p) => (
            <Chip key={p.days} label={p.label} selected={days === p.days} onPress={() => setDays(p.days)} />
          ))}
        </ScrollView>
        {consumption.error ? (
          <Notice tone="info" message={consumption.error} />
        ) : consumption.data === null ? (
          <AppText color="textSecondary">Chargement…</AppText>
        ) : consumption.data.length === 0 ? (
          <AppText color="textSecondary">Aucun produit suivi vendu sur cette période.</AppText>
        ) : (
          <Card style={styles.list}>
            {consumption.data.map((c, i) => (
              <View key={`${c.product_id}-${c.unit}`} style={[styles.row, i > 0 && styles.border]} accessible>
                <AppText style={styles.flex}>{c.product_name}</AppText>
                <AppText variant="subheading" style={styles.amount}>
                  {formatQuantity(c.consumed_milli, c.unit)}
                </AppText>
              </View>
            ))}
          </Card>
        )}
      </Section>

      <Section title="Derniers mouvements">
        {recent.error ? (
          <Notice tone="info" message={recent.error} />
        ) : recent.data === null ? (
          <AppText color="textSecondary">Chargement…</AppText>
        ) : recent.data.length === 0 ? (
          <AppText color="textSecondary">Aucun mouvement pour le moment.</AppText>
        ) : (
          <>
            <MovementList movements={recent.data} showProduct />
            <Button
              label="Historique des mouvements"
              variant="secondary"
              icon="list-outline"
              onPress={() => router.push('/mouvements')}
              fullWidth
            />
          </>
        )}
      </Section>

      {selected ? (
        <StockSheet
          key={selected.id}
          product={selected}
          onClose={() => {
            setSelected(null);
            refreshRecent(); // settings changed there also leave a movement
          }}
        />
      ) : null}
    </Screen>
  );
}

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.figure} accessible accessibilityLabel={`${label} : ${value}`}>
      <AppText variant="heading" style={styles.figureValue}>
        {value}
      </AppText>
      <AppText variant="caption" style={styles.heroLabel}>
        {label}
      </AppText>
    </View>
  );
}

function StockList({ items, onOpen }: { items: readonly StockItem[]; onOpen: (item: StockItem) => void }) {
  return (
    <Card style={styles.list}>
      {items.map((item, i) => (
        <Pressable
          key={item.productId}
          accessibilityRole="button"
          accessibilityLabel={`${item.name}, ${formatQuantity(item.quantityMilli, item.unit)}. Gérer le stock`}
          onPress={() => onOpen(item)}
          style={({ pressed }) => [styles.row, i > 0 && styles.border, pressed && styles.pressed]}>
          <View style={styles.product}>
            <AppText variant="subheading">{item.name}</AppText>
            <StockBadge item={item} />
          </View>
          <View style={styles.right}>
            <AppText variant="subheading" style={styles.amount}>
              {formatQuantity(item.quantityMilli, item.unit)}
            </AppText>
            {item.minMilli > 0 ? (
              <AppText variant="caption" color="textSecondary">
                min. {formatQuantity(item.minMilli, item.unit)}
              </AppText>
            ) : null}
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
        </Pressable>
      ))}
    </Card>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText variant="subheading" accessibilityRole="header">
        {title}
      </AppText>
      {note ? (
        <AppText variant="caption" color="textSecondary">
          {note}
        </AppText>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hero: { backgroundColor: colors.brand, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.xs },
  heroLabel: { color: colors.onBrandMuted },
  heroValue: { color: colors.onPrimary },
  figures: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  figure: { flex: 1 },
  figureValue: { color: colors.brandAccent, fontVariant: ['tabular-nums'] },
  section: { gap: spacing.sm },
  chips: { gap: spacing.sm },
  list: { padding: 0, gap: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 52,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  border: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { opacity: 0.7 },
  product: { flex: 1, gap: spacing.xs },
  right: { alignItems: 'flex-end' },
  amount: { fontVariant: ['tabular-nums'] },
});
