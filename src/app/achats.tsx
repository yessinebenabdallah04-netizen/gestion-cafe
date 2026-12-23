import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { SyncStatusBar } from '@/components/offline/SyncStatusBar';
import { PeriodFilter } from '@/components/stats/PeriodFilter';
import { LocalMovementList } from '@/components/stock/MovementList';
import { PurchaseBadge } from '@/components/stock/PurchaseBadge';
import { PurchaseDetailSheet } from '@/components/stock/PurchaseDetailSheet';
import { PurchaseSheet } from '@/components/stock/PurchaseSheet';
import { AppText, Button, Card, Chip, EmptyState, ErrorState, LoadingState, Notice, Screen, Section, TextField } from '@/components/ui';
import { toBusinessDate } from '@/lib/dates';
import { formatKnownCost, formatMillimes } from '@/lib/money';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { profitErrorMessage } from '@/lib/profit/messages';
import { withMissing } from '@/lib/profit/report';
import { formatFrDate, periodContaining, type Period } from '@/lib/stats/periods';
import { useFocusRefresh } from '@/lib/stats/useFocusRefresh';
import type { OutcomeMessage } from '@/lib/stock/outcome';
import { formatQuantity, UNITS } from '@/lib/stock/quantity';
import { fetchPurchases, REPORT_PAGE_SIZE, type PurchaseFilters, type PurchaseRow, type PurchasesPage } from '@/lib/stock/reports';
import { useDebounced } from '@/lib/useDebounced';
import { usePagedReport } from '@/lib/usePagedReport';
import { colors, radius, spacing } from '@/theme';

const load = (key: string, after: PurchaseRow | null) => fetchPurchases(JSON.parse(key) as PurchaseFilters, after);
const rowsOf = (page: PurchasesPage) => page.rows;

/** Purchases: new one, totals of the period, history and detail. */
export default function PurchasesScreen() {
  const params = useLocalSearchParams<{ produit?: string }>();
  const offline = useOffline();
  const today = toBusinessDate();
  const [period, setPeriod] = useState<Period | null>(() => (params.produit ? null : periodContaining('month', today, today)));
  const [productId, setProductId] = useState<string | null>(params.produit ?? null);
  const [search, setSearch] = useState('');
  const settledSearch = useDebounced(search);
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<PurchaseRow | null>(null);
  const [message, setMessage] = useState<OutcomeMessage | null>(null);

  const filters: PurchaseFilters = { from: period?.from ?? null, to: period?.to ?? null, productId, search: settledSearch };
  const report = usePagedReport(JSON.stringify(filters), { load, rowsOf, pageSize: REPORT_PAGE_SIZE, toMessage: profitErrorMessage });
  useFocusRefresh(report.refresh);

  const waiting = offline.localMovements.filter((m) => m.type === 'entry' && m.status !== 'synced');
  const productName = productId ? (offline.stock.items.find((i) => i.productId === productId)?.name ?? 'Produit choisi') : null;
  const refresh = report.refresh;
  const done = useCallback(
    (next: OutcomeMessage) => {
      setMessage(next);
      setCreating(false);
      setSelected(null);
      refresh();
    },
    [refresh],
  );

  return (
    <Screen onRefresh={report.refresh} refreshing={report.refreshing}>
      <SyncStatusBar onlyWhenNeeded />
      <Notice tone={message?.tone ?? 'info'} message={message?.text ?? null} onDismiss={() => setMessage(null)} />
      <Button label="Nouvel achat" icon="add-circle-outline" onPress={() => setCreating(true)} fullWidth />

      {waiting.length > 0 ? (
        <Section title="Achats non synchronisés">
          <LocalMovementList movements={waiting} onDismiss={(id) => void offline.dismissMovement(id)} />
        </Section>
      ) : null}

      <PeriodFilter period={period} today={today} onChange={setPeriod} />
      {productName ? (
        <View style={styles.chips}>
          <Chip label={`${productName}  ✕`} selected onPress={() => setProductId(null)} accessibilityHint="Afficher tous les produits" />
        </View>
      ) : null}
      <TextField
        label="Rechercher"
        value={search}
        onChangeText={setSearch}
        placeholder="Produit, fournisseur, facture…"
        autoCorrect={false}
      />

      {report.loading ? (
        <LoadingState message="Chargement des achats…" />
      ) : report.error || !report.data ? (
        <ErrorState message={report.error ?? ''} onRetry={report.reload} />
      ) : (
        <>
          <View style={styles.hero} accessible>
            <AppText variant="caption" style={styles.heroLabel}>
              Total des achats
            </AppText>
            <AppText variant="amount" style={styles.heroValue}>
              {formatKnownCost(report.data.cost, report.data.unknownCount > 0)}
            </AppText>
            <AppText variant="caption" style={styles.heroLabel}>
              {`${report.data.count} achat${report.data.count > 1 ? 's' : ''}`}
              {report.data.cancelledCount > 0 ? ` · ${report.data.cancelledCount} annulé${report.data.cancelledCount > 1 ? 's' : ''}, non compté${report.data.cancelledCount > 1 ? 's' : ''}` : ''}
            </AppText>
            {report.data.unknownCount > 0 ? (
              <AppText variant="caption" style={styles.heroAlert}>
                Total incomplet : {report.data.unknownCount} achat{report.data.unknownCount > 1 ? 's' : ''} sans prix connu.
              </AppText>
            ) : null}
          </View>
          {report.rows.length === 0 ? (
            <Card>
              <EmptyState icon="basket-outline" title="Aucun achat" message="Changez la période ou la recherche, ou enregistrez un nouvel achat." />
            </Card>
          ) : (
            <Card style={styles.list}>
              {report.rows.map((p, i) => (
                <PurchaseLine key={p.id} purchase={p} first={i === 0} onPress={() => setSelected(p)} />
              ))}
            </Card>
          )}
          <Notice tone="danger" message={report.moreError} />
          {report.hasMore ? (
            <Button label="Afficher plus d’achats" variant="secondary" icon="chevron-down" onPress={report.loadMore} loading={report.loadingMore} fullWidth />
          ) : null}
        </>
      )}

      {creating ? <PurchaseSheet onClose={() => setCreating(false)} onSaved={done} /> : null}
      {selected ? (
        <PurchaseDetailSheet key={selected.id} purchase={selected} onClose={() => setSelected(null)} onChanged={(text) => done({ tone: 'success', text })} />
      ) : null}
    </Screen>
  );
}

function PurchaseLine({ purchase: p, first, onPress }: { purchase: PurchaseRow; first: boolean; onPress: () => void }) {
  const cost = p.totalCost === null ? 'Coût inconnu' : formatMillimes(p.totalCost);
  const cancelled = p.status === 'cancelled';
  // Price corrected or part cancelled: also say what the total of the page counts for this purchase.
  const missing = p.unknownMilli > 0 ? `${formatQuantity(p.unknownMilli, p.unit)} sans coût connu` : null;
  const counted = !cancelled && p.netCost !== (p.totalCost ?? 0) ? withMissing(`Compté : ${formatKnownCost(p.netCost, missing !== null)}`, missing) : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${p.productName}, ${formatQuantity(p.quantityMilli, p.unit)}, ${cost}, ${counted ? `${counted}, ` : ''}${formatFrDate(p.day)}. Voir l’achat`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, !first && styles.border, pressed && styles.pressed]}>
      <View style={styles.flex}>
        <AppText variant="subheading">{p.productName}</AppText>
        <AppText variant="caption" color="textSecondary">
          {[formatFrDate(p.day), p.supplier, p.reference].filter(Boolean).join(' · ')}
        </AppText>
        <PurchaseBadge status={p.status} />
      </View>
      <View style={styles.right}>
        <AppText variant="subheading" color={p.totalCost === null ? 'danger' : 'text'} style={[styles.amount, cancelled && styles.struck]}>
          {cost}
        </AppText>
        <AppText variant="caption" color="textSecondary" style={styles.amount}>
          {formatQuantity(p.quantityMilli, p.unit)}
        </AppText>
        {p.unitCost !== null ? (
          <AppText variant="caption" color="textSecondary" style={styles.amount}>
            {formatMillimes(p.unitCost)} / {UNITS[p.unit].one}
          </AppText>
        ) : null}
        {counted ? (
          <AppText variant="caption" style={[styles.amount, styles.counted]}>
            {counted}
          </AppText>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: spacing.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  hero: { backgroundColor: colors.brand, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.xs },
  heroLabel: { color: colors.onBrandMuted },
  heroValue: { color: colors.onPrimary },
  heroAlert: { color: colors.brandAccent, fontWeight: '700' },
  list: { padding: 0, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
  border: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { opacity: 0.7 },
  right: { alignItems: 'flex-end', maxWidth: '50%' },
  counted: { textAlign: 'right' },
  amount: { fontVariant: ['tabular-nums'] },
  struck: { textDecorationLine: 'line-through' },
});
