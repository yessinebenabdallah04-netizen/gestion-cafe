import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { PeriodFilter } from '@/components/stats/PeriodFilter';
import { JournalList } from '@/components/stock/JournalList';
import { Button, Chip, EmptyState, ErrorState, LoadingState, Notice, Screen, TextField } from '@/components/ui';
import { useCatalog } from '@/lib/catalog/useCatalog';
import { toBusinessDate } from '@/lib/dates';
import { profitErrorMessage } from '@/lib/profit/messages';
import type { Period } from '@/lib/stats/periods';
import { useFocusRefresh } from '@/lib/stats/useFocusRefresh';
import {
  fetchJournal,
  JOURNAL_KINDS,
  NO_JOURNAL_FILTERS,
  REPORT_PAGE_SIZE,
  type JournalFilters,
  type JournalKind,
  type JournalRow,
} from '@/lib/stock/reports';
import { useDebounced } from '@/lib/useDebounced';
import { usePagedReport } from '@/lib/usePagedReport';
import { spacing } from '@/theme';

const load = (key: string, after: JournalRow | null) => fetchJournal(JSON.parse(key) as JournalFilters, after?.seq ?? null);
const rowsOf = (page: JournalRow[]) => page;

/** The stock journal, latest first: filters, search, cost of each movement and full detail. */
export default function MovementsScreen() {
  const params = useLocalSearchParams<{ produit?: string }>();
  const today = toBusinessDate();
  const { categories, products } = useCatalog();
  const [period, setPeriod] = useState<Period | null>(null);
  const [kinds, setKinds] = useState<JournalKind[]>([]);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [productId, setProductId] = useState<string | null>(params.produit ?? null);
  const [search, setSearch] = useState('');
  const settledSearch = useDebounced(search);

  const filters: JournalFilters = {
    ...NO_JOURNAL_FILTERS,
    from: period?.from ?? null,
    to: period?.to ?? null,
    kinds,
    categoryId,
    productId,
    search: settledSearch,
  };
  const journal = usePagedReport(JSON.stringify(filters), { load, rowsOf, pageSize: REPORT_PAGE_SIZE, toMessage: profitErrorMessage });
  useFocusRefresh(journal.refresh);

  const shownProducts = useMemo(
    () => products.filter((p) => categoryId === null || p.category_id === categoryId),
    [products, categoryId],
  );
  const filtered = period !== null || kinds.length > 0 || categoryId !== null || productId !== null || search.trim() !== '';

  function reset() {
    setPeriod(null);
    setKinds([]);
    setCategoryId(null);
    setProductId(null);
    setSearch('');
  }

  return (
    <Screen onRefresh={journal.refresh} refreshing={journal.refreshing}>
      <TextField
        label="Rechercher"
        value={search}
        onChangeText={setSearch}
        placeholder="Produit, motif, fournisseur, n° de vente…"
        autoCorrect={false}
      />
      <PeriodFilter period={period} today={today} onChange={setPeriod} />
      <ChipRow>
        <Chip label="Tous les types" selected={kinds.length === 0} onPress={() => setKinds([])} />
        {JOURNAL_KINDS.map(({ kind, label }) => (
          <Chip
            key={kind}
            label={label}
            selected={kinds.includes(kind)}
            onPress={() => setKinds((current) => (current.includes(kind) ? current.filter((k) => k !== kind) : [...current, kind]))}
          />
        ))}
      </ChipRow>
      <ChipRow>
        <Chip label="Toutes les catégories" selected={categoryId === null} onPress={() => setCategoryId(null)} />
        {categories.map((c) => (
          <Chip
            key={c.id}
            label={c.name}
            selected={categoryId === c.id}
            onPress={() => {
              setCategoryId(c.id);
              setProductId(null);
            }}
          />
        ))}
      </ChipRow>
      <ChipRow>
        <Chip label="Tous les produits" selected={productId === null} onPress={() => setProductId(null)} />
        {shownProducts.map((p) => (
          <Chip key={p.id} label={p.name} selected={productId === p.id} onPress={() => setProductId(p.id)} />
        ))}
      </ChipRow>
      {filtered ? <Button label="Effacer les filtres" variant="ghost" icon="refresh" onPress={reset} /> : null}

      {journal.loading ? (
        <LoadingState message="Chargement des mouvements…" />
      ) : journal.error ? (
        <ErrorState message={journal.error} onRetry={journal.reload} />
      ) : journal.rows.length === 0 ? (
        <EmptyState
          icon="list-outline"
          title="Aucun mouvement"
          message={
            filtered
              ? 'Aucun mouvement ne correspond à ces filtres.'
              : 'Les achats, pertes, sorties, corrections et ventes de produits suivis apparaîtront ici.'
          }
        />
      ) : (
        <JournalList rows={journal.rows} />
      )}
      <Notice tone="danger" message={journal.moreError} />
      {journal.hasMore ? (
        <Button label="Afficher plus de mouvements" variant="secondary" icon="chevron-down" onPress={journal.loadMore} loading={journal.loadingMore} fullWidth />
      ) : null}
    </Screen>
  );
}

function ChipRow({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({ chips: { gap: spacing.sm } });
