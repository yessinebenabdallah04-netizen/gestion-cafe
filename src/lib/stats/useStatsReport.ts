import { useCallback, useEffect, useRef, useState } from 'react';

import * as api from './api';
import { statsErrorMessage } from './messages';
import type { Period } from './periods';
import type { StatsReport } from './report';

type Request = Pick<Period, 'from' | 'to' | 'previous'>;

function requestKey(period: Request): string {
  return `${period.from}|${period.to}|${period.previous?.from ?? ''}|${period.previous?.to ?? ''}`;
}

function requestFromKey(key: string): Request {
  const [from, to, prevFrom, prevTo] = key.split('|');
  return { from, to, previous: prevFrom && prevTo ? { from: prevFrom, to: prevTo } : null };
}

/**
 * Loads the report of a period with one request. Answers that arrive after the
 * period changed are ignored, so a fast tap on ‹ › never shows the wrong period.
 * `refresh` reloads quietly (keeps the figures on screen while loading, and
 * keeps them on failure).
 */
export function useStatsReport(period: Request) {
  const key = requestKey(period);
  const [state, setState] = useState<{ key: string; report: StatsReport | null; error: string | null }>({
    key: '',
    report: null,
    error: null,
  });
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(key);

  // Never sets state synchronously: safe to call from an effect.
  const load = useCallback((k: string, quiet: boolean) => {
    api.fetchStatsReport(requestFromKey(k)).then(
      (report) => {
        if (latest.current !== k) return;
        setState({ key: k, report, error: null });
        setRefreshing(false);
      },
      (error: unknown) => {
        if (latest.current !== k) return;
        setState((s) =>
          quiet && s.key === k && s.report ? s : { key: k, report: null, error: statsErrorMessage(error) },
        );
        setRefreshing(false);
      },
    );
  }, []);

  useEffect(() => {
    latest.current = key;
    load(key, false);
  }, [key, load]);

  const reload = useCallback(() => {
    setState({ key: '', report: null, error: null });
    load(latest.current, false);
  }, [load]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    load(latest.current, true);
  }, [load]);

  const current = state.key === key ? state : null;
  return {
    report: current?.report ?? null,
    error: current?.error ?? null,
    loading: !current,
    refreshing,
    reload,
    refresh,
  };
}
