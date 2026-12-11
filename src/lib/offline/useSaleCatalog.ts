/**
 * Products and categories for the Vente screen, online or offline (see
 * catalogSource.ts). Same shape as useCatalog for the fields Vente uses.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import * as catalogApi from '@/lib/catalog/api';
import { sortCategories, sortProducts } from '@/lib/catalog/validation';
import { isNetworkError } from '@/lib/errors';
import type { Category, Product } from '@/types/models';

import { NO_CACHE_MESSAGE, resolveCatalog } from './catalogSource';
import { useOffline } from './OfflineProvider';

export function useSaleCatalog() {
  const offline = useOffline();
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [source, setSource] = useState<'server' | 'cache' | null>(null);
  const [cacheUpdatedAt, setCacheUpdatedAt] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const deps = useRef(offline);
  useEffect(() => {
    deps.current = offline;
  }, [offline]);

  const load = useCallback(async (): Promise<string | null> => {
    const { online, saveCatalog, loadCatalog } = deps.current;
    const result = await resolveCatalog({ online, fetchServer: catalogApi.fetchCatalog, saveCache: saveCatalog, loadCache: loadCatalog });
    if (result.ok) {
      setCategories(sortCategories(result.categories));
      setProducts(sortProducts(result.products));
      setSource(result.source);
      setCacheUpdatedAt(result.source === 'cache' ? result.updatedAt : null);
      return null;
    }
    return !online || isNetworkError(result.error)
      ? NO_CACHE_MESSAGE
      : 'Les produits n’ont pas pu être chargés. ' + NO_CACHE_MESSAGE;
  }, []);

  const ready = offline.ready || offline.dbError !== null;
  useEffect(() => {
    if (!ready) return;
    let active = true;
    load()
      .then((error) => active && setLoadError(error))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [attempt, load, ready, offline.online]);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setAttempt((n) => n + 1);
  }, []);

  /** Quiet refresh: keeps what is on screen if nothing better is available. */
  const refresh = useCallback(() => {
    load().then(
      (error) => {
        if (!error) setLoadError(null);
      },
      () => undefined,
    );
  }, [load]);

  return { categories, products, loading, loadError, source, cacheUpdatedAt, reload, refresh };
}
