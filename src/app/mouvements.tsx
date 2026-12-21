import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { MovementList } from '@/components/stock/MovementList';
import { Button, Chip, EmptyState, ErrorState, LoadingState, Notice, Screen } from '@/components/ui';
import { useKeyedData } from '@/lib/closing/useKeyedData';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { useFocusRefresh } from '@/lib/stats/useFocusRefresh';
import { fetchMovements, MOVEMENTS_PAGE_SIZE } from '@/lib/stock/api';
import { stockErrorMessage } from '@/lib/stock/messages';
import { spacing } from '@/theme';
import type { StockMovement } from '@/types/models';

const ALL = 'all';
const loadFirstPage = (key: string) => fetchMovements(key === ALL ? null : key);

/** The stock journal, latest first, for every product or one of them. */
export default function MovementsScreen() {
  const params = useLocalSearchParams<{ produit?: string }>();
  const { stock } = useOffline();
  const [product, setProduct] = useState(params.produit ?? ALL);
  const first = useKeyedData(product, loadFirstPage, stockErrorMessage);
  const [older, setOlder] = useState<{ key: string; rows: StockMovement[]; end: boolean }>({ key: product, rows: [], end: false });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  useFocusRefresh(first.refresh);

  const extra = older.key === product ? older : null;
  // A refreshed first page can overlap the older pages already loaded.
  const movements = useMemo(() => {
    const page = first.data ?? [];
    const seen = new Set(page.map((m) => m.id));
    return [...page, ...(extra?.rows ?? []).filter((m) => !seen.has(m.id))];
  }, [first.data, extra]);
  const hasMore = first.data?.length === MOVEMENTS_PAGE_SIZE && !extra?.end;

  async function loadMore() {
    const last = movements[movements.length - 1];
    if (!last || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchMovements(product === ALL ? null : product, last.seq);
      setOlder((current) => ({
        key: product,
        rows: [...(current.key === product ? current.rows : []), ...page],
        end: page.length < MOVEMENTS_PAGE_SIZE,
      }));
    } catch (error) {
      setMoreError(stockErrorMessage(error));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <Screen onRefresh={first.refresh} refreshing={first.refreshing}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Chip label="Tous les produits" selected={product === ALL} onPress={() => setProduct(ALL)} />
        {stock.items.map((i) => (
          <Chip key={i.productId} label={i.name} selected={product === i.productId} onPress={() => setProduct(i.productId)} />
        ))}
      </ScrollView>
      {first.loading ? (
        <LoadingState message="Chargement des mouvements…" />
      ) : first.error ? (
        <ErrorState message={first.error} onRetry={first.reload} />
      ) : movements.length === 0 ? (
        <EmptyState icon="list-outline" title="Aucun mouvement" message="Les entrées, sorties, corrections et ventes de produits suivis apparaîtront ici." />
      ) : (
        <MovementList movements={movements} showProduct={product === ALL} />
      )}
      <Notice tone="danger" message={moreError} />
      {hasMore ? (
        <Button label="Afficher plus de mouvements" variant="secondary" icon="chevron-down" onPress={loadMore} loading={loadingMore} fullWidth />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({ chips: { gap: spacing.sm } });
