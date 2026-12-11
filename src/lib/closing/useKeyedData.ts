import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Loads the data of `key` (a business date…) with `loader`. Answers that
 * arrive after the key changed are ignored. `refresh` reloads quietly (keeps
 * the data on screen, also on failure); `replace` shows data the screen
 * already has (for example the closing just stored) without a new request.
 */
export function useKeyedData<T>(key: string, loader: (key: string) => Promise<T>, toMessage: (e: unknown) => string) {
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({
    key: '',
    data: null,
    error: null,
  });
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(key);
  const loaderRef = useRef(loader);
  const messageRef = useRef(toMessage);
  useEffect(() => {
    loaderRef.current = loader;
    messageRef.current = toMessage;
  });

  // Never sets state synchronously: safe to call from an effect.
  const load = useCallback((k: string, quiet: boolean) => {
    loaderRef.current(k).then(
      (data) => {
        if (latest.current !== k) return;
        setState({ key: k, data, error: null });
        setRefreshing(false);
      },
      (error: unknown) => {
        if (latest.current !== k) return;
        setState((s) =>
          quiet && s.key === k && s.data ? s : { key: k, data: null, error: messageRef.current(error) },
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
    setState({ key: '', data: null, error: null });
    load(latest.current, false);
  }, [load]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    load(latest.current, true);
  }, [load]);

  const replace = useCallback((data: T) => {
    setState({ key: latest.current, data, error: null });
  }, []);

  const current = state.key === key ? state : null;
  return {
    data: current?.data ?? null,
    error: current?.error ?? null,
    loading: !current,
    refreshing,
    reload,
    refresh,
    replace,
  };
}
