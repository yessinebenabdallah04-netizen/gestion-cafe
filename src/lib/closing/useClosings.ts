import { useCallback, useEffect, useState } from 'react';

import * as api from './api';
import type { ClosingListItem } from './closing';
import { closingErrorMessage } from './messages';

/** Closing history, newest day first, loaded page by page. */
export function useClosings() {
  const [closings, setClosings] = useState<ClosingListItem[]>([]);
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
      .fetchClosings(0)
      .then(
        (page) => {
          if (!active) return;
          setClosings(page);
          setHasMore(page.length === api.CLOSINGS_PAGE_SIZE);
          setLoadError(null);
        },
        (error: unknown) => {
          if (active) setLoadError(closingErrorMessage(error, 'load'));
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  const reload = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    setAttempt((n) => n + 1);
  }, []);

  /** Quiet refresh of the first page; keeps what is on screen on failure. */
  const refresh = useCallback(() => {
    api.fetchClosings(0).then(
      (page) => {
        setClosings(page);
        setHasMore(page.length === api.CLOSINGS_PAGE_SIZE);
        setLoadError(null);
      },
      () => {},
    );
  }, []);

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api.fetchClosings(closings.length);
      setClosings((current) => {
        const known = new Set(current.map((c) => c.id));
        return [...current, ...page.filter((c) => !known.has(c.id))];
      });
      setHasMore(page.length === api.CLOSINGS_PAGE_SIZE);
    } catch (error) {
      setMoreError(closingErrorMessage(error, 'load'));
    } finally {
      setLoadingMore(false);
    }
  }, [closings.length]);

  return { closings, loading, loadError, hasMore, loadingMore, moreError, reload, refresh, loadMore };
}
