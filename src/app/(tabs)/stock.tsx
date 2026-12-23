import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { SyncStatusBar } from '@/components/offline/SyncStatusBar';
import { JournalList } from '@/components/stock/JournalList';
import { LocalMovementList } from '@/components/stock/MovementList';
import { PurchaseSheet } from '@/components/stock/PurchaseSheet';
import { StockBadge } from '@/components/stock/StockBadge';
import { StockSheet } from '@/components/stock/StockSheet';
import { AppText, Badge, Button, Card, Chip, EmptyState, ErrorState, Notice, Screen, Section } from '@/components/ui';
import { useKeyedData } from '@/lib/closing/useKeyedData';
import { addDays, formatDateTimeFr, toBusinessDate } from '@/lib/dates';
import { useCatalog } from '@/lib/catalog/useCatalog';
import { formatKnownCost } from '@/lib/money';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { useFocusRefresh } from '@/lib/stats/useFocusRefresh';
import { profitErrorMessage } from '@/lib/profit/messages';
import { fetchConsumption } from '@/lib/stock/api';
import { MOVEMENT_LABELS, STOCK_MESSAGES, stockErrorMessage } from '@/lib/stock/messages';
import type { OutcomeMessage } from '@/lib/stock/outcome';
import { formatQuantity } from '@/lib/stock/quantity';
import { fetchJournal, fetchStockReport, NO_JOURNAL_FILTERS } from '@/lib/stock/reports';
import { summarizeStock } from '@/lib/stock/stock';
import { inView, knownStockValue, stockTable, type StockLine, type StockView } from '@/lib/stock/table';
import { colors, radius, spacing } from '@/theme';

const PERIODS = [
  { days: 1, label: 'Aujourd’hui' },
  { days: 7, label: '7 jours' },
  { days: 30, label: '30 jours' },
] as const;
const RECENT_MOVEMENTS = 5;

type Selected = { id: string; name: string };

const VIEWS: { view: StockView; label: string }[] = [
  { view: 'all', label: 'Tous' },
  { view: 'alerts', label: 'À réapprovisionner' },
  { view: 'unknown', label: 'Coût inconnu' },
  { view: 'untracked', label: 'Non suivis' },
  { view: 'anomalies', label: 'Anomalies' },
];

const loadRecent = () => fetchJournal(NO_JOURNAL_FILTERS, null, RECENT_MOVEMENTS);
const loadReport = () => fetchStockReport();
/** key = "2026-12-15|2026-12-21" */
const loadConsumption = (key: string) => {
  const [from, to] = key.split('|');
  return fetchConsumption(from, to);
};

export default function StockScreen() {
  const offline = useOffline();
  const { stock, refreshStock } = offline;
  const [selected, setSelected] = useState<Selected | null>(null);
  const [days, setDays] = useState<number>(7);
  const today = toBusinessDate();
  const consumption = useKeyedData(`${addDays(today, 1 - days)}|${today}`, loadConsumption, stockErrorMessage);
  const recent = useKeyedData('recent', loadRecent, profitErrorMessage);
  const report = useKeyedData('stock', loadReport, profitErrorMessage);
  const { products, categories, refresh: refreshCatalog } = useCatalog();
  const [view, setView] = useState<StockView>('all');
  const [buying, setBuying] = useState(false);
  const [message, setMessage] = useState<OutcomeMessage | null>(null);

  const refreshReport = report.refresh;
  const refreshConsumption = consumption.refresh;
  const refreshRecent = recent.refresh;
  const refreshAll = useCallback(() => {
    void refreshStock();
    refreshReport();
    refreshCatalog();
    refreshConsumption();
    refreshRecent();
  }, [refreshStock, refreshReport, refreshCatalog, refreshConsumption, refreshRecent]);
  useFocusRefresh(refreshAll);

  const summary = useMemo(() => summarizeStock(stock.items), [stock.items]);
  const lines = useMemo(() => stockTable(stock.items, report.data, { products, categories }), [stock.items, report.data, products, categories]);
  const visible = lines.filter((l) => inView(l, view));
  const value = knownStockValue(report.data);
  const unknown = lines.filter((l) => inView(l, 'unknown')).length;
  const waiting = offline.localMovements.filter((m) => m.status !== 'synced');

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
          Valeur du stock (coût d’achat connu)
        </AppText>
        <AppText variant="amount" style={styles.heroValue}>
          {value === null ? '—' : formatKnownCost(value, unknown > 0)}
        </AppText>
        <AppText variant="caption" style={styles.heroLabel}>
          {value === null
            ? report.error
              ? 'La valeur s’affiche avec une connexion au serveur.'
              : 'Calcul de la valeur…'
            : STOCK_MESSAGES.stockValue}
        </AppText>
        {value !== null && waiting.length > 0 ? (
          <AppText variant="caption" style={styles.heroLabel}>
            Les opérations en attente de synchronisation ne sont pas encore comprises dans la valeur.
          </AppText>
        ) : null}
        {unknown > 0 ? (
          <AppText variant="caption" style={styles.heroAlert}>
            Valeur incomplète : {unknown} produit{unknown > 1 ? 's' : ''} avec un coût d’achat inconnu.
          </AppText>
        ) : null}
        <View style={styles.figures}>
          <Figure label="Produits suivis" value={summary.tracked} />
          <Figure label="Stock faible" value={summary.low} />
          <Figure label="Rupture" value={summary.out} />
        </View>
      </View>

      <Notice tone={message?.tone ?? 'info'} message={message?.text ?? null} onDismiss={() => setMessage(null)} />
      {report.error && offline.online ? <Notice tone="info" message={report.error} /> : null}
      <Button label="Nouvel achat" icon="add-circle-outline" onPress={() => setBuying(true)} fullWidth />
      <View style={styles.links}>
        <Button label="Achats" icon="basket-outline" variant="secondary" onPress={() => router.push('/achats')} />
        <Button label="Historique" icon="list-outline" variant="secondary" onPress={() => router.push('/mouvements')} />
        <Button label="Rentabilité" icon="trending-up-outline" variant="secondary" onPress={() => router.push('/rentabilite')} />
      </View>

      {waiting.length > 0 ? (
        <Section title="Mouvements non synchronisés">
          <LocalMovementList movements={waiting} onDismiss={(id) => void offline.dismissMovement(id)} />
        </Section>
      ) : null}

      <Section title="Tableau de stock" note="Touchez un produit pour enregistrer un achat, une perte, un comptage, ou changer ses réglages.">
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {VIEWS.map((v) => {
            const count = lines.filter((l) => inView(l, v.view)).length;
            return v.view === 'anomalies' && count === 0 ? null : (
              <Chip key={v.view} label={`${v.label} (${count})`} selected={view === v.view} onPress={() => setView(v.view)} />
            );
          })}
        </ScrollView>
        {visible.length > 0 ? (
          <Card style={styles.list}>
            {visible.map((line, i) => (
              <StockRow key={line.productId} line={line} first={i === 0} onPress={() => setSelected({ id: line.productId, name: line.name })} />
            ))}
          </Card>
        ) : (
          <Card>
            <EmptyState
              icon={view === 'all' ? 'cube-outline' : 'checkmark-circle-outline'}
              title={view === 'all' ? (report.loading ? 'Chargement…' : 'Aucun produit') : 'Rien à signaler'}
              message={view === 'all' ? 'Ajoutez vos produits dans Paramètres → Produits et catégories.' : 'Aucun produit dans cette liste.'}
            />
          </Card>
        )}
      </Section>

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
            <JournalList rows={recent.data} />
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
            refreshRecent(); // what was done there leaves a movement and changes the value
            refreshReport();
          }}
        />
      ) : null}
      {buying ? (
        <PurchaseSheet
          onClose={() => setBuying(false)}
          onSaved={(saved) => {
            setBuying(false);
            setMessage(saved);
            refreshRecent();
            refreshReport();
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

function StockRow({ line, first, onPress }: { line: StockLine; first: boolean; onPress: () => void }) {
  const { item } = line;
  const quantity = item ? formatQuantity(item.quantityMilli, item.unit) : null;
  const allUnknown = item !== null && line.unknownMilli > 0 && line.value === 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item ? `${line.name}, ${quantity}. Gérer le stock` : `${line.name}, stock non suivi. Activer`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, !first && styles.border, pressed && styles.pressed]}>
      <View style={styles.product}>
        <AppText variant="subheading">{line.active ? line.name : `${line.name} (désactivé)`}</AppText>
        {line.category ? (
          <AppText variant="caption" color="textSecondary">
            {line.category}
          </AppText>
        ) : null}
        <View style={styles.badges}>
          {item ? <StockBadge item={item} /> : <Badge label="Non suivi" icon="eye-off-outline" tone="neutral" />}
          {line.unknownMilli > 0 ? <Badge label="Coût inconnu" icon="help-circle-outline" tone="danger" /> : null}
          {line.anomaly ? <Badge label="Anomalie : à recompter" icon="warning-outline" tone="danger" /> : null}
        </View>
        {line.last ? (
          <AppText variant="caption" color="textSecondary">
            {MOVEMENT_LABELS[line.last.type]} · {formatDateTimeFr(new Date(line.last.at))}
          </AppText>
        ) : null}
      </View>
      {item ? (
        <View style={styles.right}>
          <AppText variant="subheading" style={styles.amount}>
            {quantity}
          </AppText>
          {item.minMilli > 0 ? (
            <AppText variant="caption" color="textSecondary">
              min. {formatQuantity(item.minMilli, item.unit)}
            </AppText>
          ) : null}
          {line.value !== null && !allUnknown ? (
            <AppText variant="caption" color="textSecondary" style={styles.amount}>
              {formatKnownCost(line.value, line.unknownMilli > 0)}
            </AppText>
          ) : null}
          {line.unknownMilli > 0 ? (
            <AppText variant="caption" color="textSecondary">
              {formatQuantity(line.unknownMilli, item.unit)} sans coût connu
            </AppText>
          ) : null}
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hero: { backgroundColor: colors.brand, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.xs },
  heroLabel: { color: colors.onBrandMuted },
  heroValue: { color: colors.onPrimary },
  heroAlert: { color: colors.brandAccent, fontWeight: '700' },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  figures: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  figure: { flex: 1 },
  figureValue: { color: colors.brandAccent, fontVariant: ['tabular-nums'] },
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
