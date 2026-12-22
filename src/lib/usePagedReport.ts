import { useCallback, useMemo, useState } from 'react';

import { useKeyedData } from '@/lib/closing/useKeyedData';

/**
 * A report loaded one page at a time. `key` identifies the filters (JSON): pages
 * of other filters are dropped, and rows shown twice after a refresh are merged.
 */
export function usePagedReport<P, R extends { id: string }>(
  key: string,
  options: {
    load: (key: string, after: R | null) => Promise<P>;
    rowsOf: (page: P) => R[];
    pageSize: number;
    toMessage: (error: unknown) => string;
  },
) {
  const { load, rowsOf, pageSize, toMessage } = options;
  const first = useKeyedData(key, (k) => load(k, null), toMessage);
  const [older, setOlder] = useState<{ key: string; rows: R[]; end: boolean }>({ key: '', rows: [], end: false });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<{ key: string; text: string } | null>(null);
  const extra = older.key === key ? older : null;

  const rows = useMemo(() => {
    const page = first.data ? rowsOf(first.data) : [];
    const seen = new Set(page.map((r) => r.id));
    return [...page, ...(extra?.rows ?? []).filter((r) => !seen.has(r.id))];
  }, [first.data, extra, rowsOf]);
  const hasMore = first.data !== null && rowsOf(first.data).length === pageSize && !extra?.end;

  async function loadMore() {
    const last = rows[rows.length - 1];
    if (!last || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = rowsOf(await load(key, last));
      setOlder((current) => ({
        key,
        rows: [...(current.key === key ? current.rows : []), ...page],
        end: page.length < pageSize,
      }));
    } catch (error) {
      setMoreError({ key, text: toMessage(error) });
    } finally {
      setLoadingMore(false);
    }
  }

  // Older pages may show rows that have changed since: they are loaded again on demand.
  const refreshFirst = first.refresh;
  const refresh = useCallback(() => {
    setOlder({ key: '', rows: [], end: false });
    refreshFirst();
  }, [refreshFirst]);

  return { ...first, refresh, rows, hasMore, loadMore, loadingMore, moreError: moreError?.key === key ? moreError.text : null };
}
