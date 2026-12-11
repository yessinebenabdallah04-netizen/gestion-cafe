/**
 * Catalog state for the Produits screen: loads categories and products for the
 * signed-in owner and applies each change locally after the server confirms it.
 */
import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';

import type { Category, Product } from '@/types/models';

import * as api from './api';
import { catalogErrorMessage, sortCategories, sortProducts, type CatalogAction } from './validation';

export type CatalogState = {
  categories: Category[];
  products: Product[];
  loading: boolean;
  /** French message when loading failed, otherwise null. */
  loadError: string | null;
  reload: () => Promise<void>;
  /** Quiet refetch (e.g. when a screen comes back into view); keeps the current data on failure. */
  refresh: () => void;
  /** Runs a change; resolves with a French error message, or null on success. */
  run: <T>(action: CatalogAction, operation: () => Promise<T>, apply: (result: T) => void) => Promise<string | null>;
  setCategories: Dispatch<SetStateAction<Category[]>>;
  setProducts: Dispatch<SetStateAction<Product[]>>;
};

export function useCatalog(): CatalogState {
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Incremented by reload() to fetch again.
  const [attempt, setAttempt] = useState(0);

  // Loads when the screen opens and after each reload (loading starts as true).
  useEffect(() => {
    let active = true;
    api
      .fetchCatalog()
      .then(
        (catalog) => {
          if (!active) return;
          setCategories(sortCategories(catalog.categories));
          setProducts(sortProducts(catalog.products));
          setLoadError(null);
        },
        (error: unknown) => {
          if (active) setLoadError(catalogErrorMessage(error, 'load'));
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  /** Retry after an error (called from a button). */
  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setAttempt((n) => n + 1);
  }, []);

  const refresh = useCallback(() => {
    api.fetchCatalog().then(
      (catalog) => {
        setCategories(sortCategories(catalog.categories));
        setProducts(sortProducts(catalog.products));
        setLoadError(null);
      },
      () => {
        // Keep the products already on screen.
      },
    );
  }, []);

  const run = useCallback(async <T>(action: CatalogAction, operation: () => Promise<T>, apply: (result: T) => void) => {
    try {
      apply(await operation());
      return null;
    } catch (error) {
      return catalogErrorMessage(error, action);
    }
  }, []);

  return { categories, products, loading, loadError, reload, refresh, run, setCategories, setProducts };
}
