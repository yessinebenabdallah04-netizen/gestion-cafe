/**
 * Products and categories: input validation, search/filter helpers and French
 * error messages. Pure functions (no Supabase import) so they are easy to test.
 * Prices are always integer millimes, parsed from the typed text.
 */
import { formatMillimes, parseDinarsToMillimes, type Millimes } from '@/lib/money';
import type { Category, Product } from '@/types/models';

/** Same limits as the database checks (supabase/migrations). */
export const PRODUCT_NAME_MAX = 80;
export const CATEGORY_NAME_MAX = 50;
/** 10 000 DT: far above any café price, catches typing mistakes. */
export const PRICE_MAX_MILLIMES: Millimes = 10_000_000;

export type ProductFormInput = { name: string; price: string; categoryId: string | null; isActive: boolean };
export type ProductValues = { name: string; price_millimes: Millimes; category_id: string; is_active: boolean };
export type ProductFormErrors = Partial<Record<'name' | 'price' | 'categoryId', string>>;

export type CategoryFormInput = { name: string };
export type CategoryValues = { name: string };
export type CategoryFormErrors = Partial<Record<'name', string>>;

export type Validation<V, E> = { ok: true; values: V } | { ok: false; errors: E };

/** Trims and collapses inner whitespace: "  Café   direct " -> "Café direct". */
export function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/** Case- and accent-insensitive key, used for duplicate checks and search. */
export function nameKey(name: string): string {
  return cleanName(name).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Same rule as the database unique index: lower(btrim(name)), accents kept. */
function dbNameKey(name: string): string {
  return cleanName(name).toLowerCase();
}

export function validateProduct(
  input: ProductFormInput,
  context: {
    products: readonly Pick<Product, 'id' | 'name'>[];
    categories: readonly Pick<Category, 'id'>[];
    editingId?: string;
  },
): Validation<ProductValues, ProductFormErrors> {
  const errors: ProductFormErrors = {};
  const name = cleanName(input.name);
  if (!name) errors.name = 'Saisissez le nom du produit.';
  else if (name.length > PRODUCT_NAME_MAX) errors.name = `Le nom ne doit pas dépasser ${PRODUCT_NAME_MAX} caractères.`;
  else if (context.products.some((p) => p.id !== context.editingId && dbNameKey(p.name) === dbNameKey(name))) {
    errors.name = 'Un produit porte déjà ce nom.';
  }

  const price = parseDinarsToMillimes(input.price);
  if (!input.price.trim()) errors.price = 'Saisissez le prix.';
  else if (price === null) errors.price = 'Prix invalide. Exemple : 1.500 (3 décimales au maximum).';
  else if (price <= 0) errors.price = 'Le prix doit être supérieur à 0.';
  else if (price > PRICE_MAX_MILLIMES)
    errors.price = `Le prix ne peut pas dépasser ${formatMillimes(PRICE_MAX_MILLIMES)}.`;

  if (!input.categoryId) errors.categoryId = 'Choisissez une catégorie.';
  else if (!context.categories.some((c) => c.id === input.categoryId)) errors.categoryId = 'Catégorie introuvable.';

  if (Object.keys(errors).length > 0 || price === null || !input.categoryId) return { ok: false, errors };
  return {
    ok: true,
    values: { name, price_millimes: price, category_id: input.categoryId, is_active: input.isActive },
  };
}

export function validateCategory(
  input: CategoryFormInput,
  context: { categories: readonly Pick<Category, 'id' | 'name'>[]; editingId?: string },
): Validation<CategoryValues, CategoryFormErrors> {
  const name = cleanName(input.name);
  if (!name) return { ok: false, errors: { name: 'Saisissez le nom de la catégorie.' } };
  if (name.length > CATEGORY_NAME_MAX) {
    return { ok: false, errors: { name: `Le nom ne doit pas dépasser ${CATEGORY_NAME_MAX} caractères.` } };
  }
  if (context.categories.some((c) => c.id !== context.editingId && dbNameKey(c.name) === dbNameKey(name))) {
    return { ok: false, errors: { name: 'Une catégorie porte déjà ce nom.' } };
  }
  return { ok: true, values: { name } };
}

/** Price shown in the edit form: 1500 -> "1.500". */
export function priceInputFromMillimes(value: Millimes): string {
  return formatMillimes(value, { withCurrency: false }).replace(/\s/g, '');
}

export type ProductFilter = { search: string; categoryId: string | null; showInactive: boolean };

export function filterProducts<P extends Pick<Product, 'name' | 'category_id' | 'is_active'>>(
  products: readonly P[],
  filter: ProductFilter,
): P[] {
  const query = nameKey(filter.search);
  return products.filter(
    (p) =>
      (filter.showInactive || p.is_active) &&
      (!filter.categoryId || p.category_id === filter.categoryId) &&
      (!query || nameKey(p.name).includes(query)),
  );
}

/** Categories by sort_order then name; products by name (French collation). */
export function sortCategories<C extends Pick<Category, 'name' | 'sort_order'>>(categories: readonly C[]): C[] {
  return [...categories].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'fr'));
}

export function sortProducts<P extends Pick<Product, 'name'>>(products: readonly P[]): P[] {
  return [...products].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

export function nextSortOrder(categories: readonly Pick<Category, 'sort_order'>[]): number {
  return categories.reduce((max, c) => Math.max(max, c.sort_order), 0) + 1;
}

export function countProductsByCategory(products: readonly Pick<Product, 'category_id'>[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of products) counts.set(p.category_id, (counts.get(p.category_id) ?? 0) + 1);
  return counts;
}

export const CATALOG_MESSAGES = {
  duplicateProduct: 'Un produit porte déjà ce nom.',
  duplicateCategory: 'Une catégorie porte déjà ce nom.',
  productHasSales:
    'Ce produit figure dans des ventes : il ne peut pas être supprimé. Désactivez-le pour qu’il ne soit plus proposé à la vente.',
  categoryHasProducts:
    'Cette catégorie contient des produits. Déplacez-les vers une autre catégorie ou supprimez-les d’abord.',
  invalid: 'Valeur refusée par le serveur. Vérifiez les champs.',
  forbidden: 'Action non autorisée. Reconnectez-vous puis réessayez.',
  notFound: 'Élément introuvable : il a peut-être déjà été supprimé.',
  network: 'Connexion au serveur impossible. Vérifiez votre connexion Internet et réessayez.',
  unknown: 'Une erreur inattendue est survenue. Réessayez.',
} as const;

export type CatalogAction =
  'createProduct' | 'updateProduct' | 'deleteProduct' | 'createCategory' | 'updateCategory' | 'deleteCategory' | 'load';

type PgErrorShape = { code?: unknown; message?: unknown; name?: unknown; status?: unknown };

/** Maps a PostgREST / network error to a French message for the owner. */
export function catalogErrorMessage(error: unknown, action: CatalogAction): string {
  if (!error || typeof error !== 'object') return CATALOG_MESSAGES.unknown;
  const { code, message, name } = error as PgErrorShape;
  const text = typeof message === 'string' ? message.toLowerCase() : '';
  const isCategory = action === 'createCategory' || action === 'updateCategory' || action === 'deleteCategory';

  if (code === '23505') return isCategory ? CATALOG_MESSAGES.duplicateCategory : CATALOG_MESSAGES.duplicateProduct;
  if (code === '23503' || code === '23001') {
    if (action === 'deleteProduct') return CATALOG_MESSAGES.productHasSales;
    if (action === 'deleteCategory') return CATALOG_MESSAGES.categoryHasProducts;
    return CATALOG_MESSAGES.invalid;
  }
  if (code === '23514' || code === '23502' || code === '22P02' || code === '22001') return CATALOG_MESSAGES.invalid;
  if (code === '42501' || code === 'PGRST301' || code === 'PGRST303') return CATALOG_MESSAGES.forbidden;
  if (code === 'PGRST116') return CATALOG_MESSAGES.notFound;
  if (
    name === 'TypeError' ||
    text.includes('failed to fetch') ||
    text.includes('network request failed') ||
    text.includes('networkerror')
  ) {
    return CATALOG_MESSAGES.network;
  }
  return CATALOG_MESSAGES.unknown;
}
