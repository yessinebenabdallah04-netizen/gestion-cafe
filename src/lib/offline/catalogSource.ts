/**
 * Where the Vente screen takes its products from: the server when it answers
 * (the copy on the device is then refreshed), otherwise the copy saved on the
 * device the last time the app was online. Never invents a product or price.
 */
import type { Category, Product } from '@/types/models';

import type { CachedCatalog } from './store';

export type CatalogResult =
  | { ok: true; source: 'server'; categories: Category[]; products: Product[]; cacheError: boolean }
  | { ok: true; source: 'cache'; categories: Category[]; products: Product[]; updatedAt: string }
  | { ok: false; noCache: boolean; error: unknown };

export const NO_CACHE_MESSAGE =
  'Aucune liste de produits n’est encore enregistrée sur cet appareil. Connectez-vous à Internet une première fois pour la charger : les ventes hors ligne seront ensuite possibles.';

export async function resolveCatalog(deps: {
  online: boolean;
  fetchServer: () => Promise<{ categories: Category[]; products: Product[] }>;
  saveCache: (catalog: { categories: Category[]; products: Product[] }) => Promise<void>;
  loadCache: () => Promise<CachedCatalog | null>;
}): Promise<CatalogResult> {
  let serverError: unknown = null;
  if (deps.online) {
    try {
      const catalog = await deps.fetchServer();
      let cacheError = false;
      try {
        await deps.saveCache(catalog);
      } catch {
        cacheError = true; // the screen still works; the previous copy stays on the device
      }
      return { ok: true, source: 'server', ...catalog, cacheError };
    } catch (error) {
      serverError = error;
    }
  }
  const cached = await deps.loadCache().catch(() => null);
  if (cached) return { ok: true, source: 'cache', categories: cached.categories, products: cached.products, updatedAt: cached.updatedAt };
  return { ok: false, noCache: true, error: serverError };
}
