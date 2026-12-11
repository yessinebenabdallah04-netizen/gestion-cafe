import { useCallback, useEffect, useState } from 'react';

import type { Sale } from '@/types/models';

import * as api from './api';
import { saleErrorMessage } from './messages';

/** Sales history, newest first, loaded page by page. */
export function useSales() {
  const [sales, setSales] = useState<Sale[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  // Incremented by reload() to fetch again.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api
      .fetchSales(0)
      .then(
        (page) => {
          if (!active) return;
          setSales(page);
          setHasMore(page.length === api.SALES_PAGE_SIZE);
          setLoadError(null);
        },
        (error: unknown) => {
          if (active) setLoadError(saleErrorMessage(error, 'load'));
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  /** Full reload with the loading state (retry after an error). */
  const reload = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    setAttempt((n) => n + 1);
  }, []);

  /** Quiet refresh of the first page (when the screen comes back into view). */
  const refresh = useCallback(() => {
    api.fetchSales(0).then(
      (page) => {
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
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api.fetchSales(sales.length);
      setSales((current) => {
        const known = new Set(current.map((s) => s.id));
        return [...current, ...page.filter((s) => !known.has(s.id))];
      });
      setHasMore(page.length === api.SALES_PAGE_SIZE);
    } catch (error) {
      setMoreError(saleErrorMessage(error, 'load'));
    } finally {
      setLoadingMore(false);
    }
  }, [sales.length]);

  const replaceSale = useCallback((sale: Sale) => {
    setSales((current) => current.map((s) => (s.id === sale.id ? sale : s)));
  }, []);

  return { sales, loading, loadError, hasMore, loadingMore, moreError, reload, refresh, loadMore, replaceSale };
}
