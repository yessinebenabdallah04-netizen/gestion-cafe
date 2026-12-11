import { useCallback, useEffect, useRef, useState } from 'react';

import type { Sale } from '@/types/models';

import * as api from './api';
import { paramsFromKey } from './filters';
import { saleErrorMessage } from './messages';

/** Key of the unfiltered history (see filters.ts paramsKey). */
export const ALL_SALES_KEY = '||||';

/**
 * Sales history, newest first, loaded page by page. `filterKey` (paramsKey of
 * the filters) selects the sales; a new key reloads from the first page and
 * answers for an older key are ignored.
 */
export function useSales(filterKey: string = ALL_SALES_KEY) {
  const [sales, setSales] = useState<Sale[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  // Incremented by reload() to fetch again.
  const [attempt, setAttempt] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const latest = useRef(filterKey);

  useEffect(() => {
    latest.current = filterKey;
    let active = true;
    api
      .fetchFilteredSales(paramsFromKey(filterKey), 0)
      .then(
        (page) => {
          if (!active) return;
          setSales(page);
          setHasMore(page.length === api.SALES_PAGE_SIZE);
          setLoadError(null);
          setMoreError(null);
          setLoadedKey(filterKey);
        },
        (error: unknown) => {
          if (!active) return;
          setLoadError(saleErrorMessage(error, 'load'));
          setLoadedKey(filterKey);
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attempt, filterKey]);

  /** Full reload with the loading state (retry after an error). */
  const reload = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    setAttempt((n) => n + 1);
  }, []);

  /** Quiet refresh of the first page (when the screen comes back into view). */
  const refresh = useCallback(() => {
    const key = latest.current;
    api.fetchFilteredSales(paramsFromKey(key), 0).then(
      (page) => {
        if (latest.current !== key) return;
        setSales(page);
        setHasMore(page.length === api.SALES_PAGE_SIZE);
        setLoadError(null);
      },
      () => {
        // Keep what is on screen; the owner can retry with the refresh button.
      },
    );
  }, []);

  const loadMore = useCallback(async () => {
    const key = latest.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api.fetchFilteredSales(paramsFromKey(key), sales.length);
      if (latest.current !== key) return;
      setSales((current) => {
        const known = new Set(current.map((s) => s.id));
        return [...current, ...page.filter((s) => !known.has(s.id))];
      });
      setHasMore(page.length === api.SALES_PAGE_SIZE);
    } catch (error) {
      if (latest.current === key) setMoreError(saleErrorMessage(error, 'load'));
    } finally {
      setLoadingMore(false);
    }
  }, [sales.length]);

  const replaceSale = useCallback((sale: Sale) => {
    setSales((current) => current.map((s) => (s.id === sale.id ? sale : s)));
  }, []);

  // While a new filter loads, the previous list stays hidden behind the loading state.
  const stale = loadedKey !== filterKey;
  return {
    sales: stale ? [] : sales,
    loading: loading || stale,
    loadError: stale ? null : loadError,
    hasMore: !stale && hasMore,
    loadingMore,
    moreError,
    reload,
    refresh,
    loadMore,
    replaceSale,
  };
}
