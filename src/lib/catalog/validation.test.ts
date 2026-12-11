import {
  CATALOG_MESSAGES,
  catalogErrorMessage,
  cleanName,
  countProductsByCategory,
  filterProducts,
  nextSortOrder,
  PRICE_MAX_MILLIMES,
  priceInputFromMillimes,
  sortCategories,
  validateCategory,
  validateProduct,
} from './validation';

const categories = [
  { id: 'cat-cafe', name: 'Café', sort_order: 1 },
  { id: 'cat-eau', name: 'Eau', sort_order: 3 },
  { id: 'cat-the', name: 'Thé', sort_order: 4 },
];
const products = [
  { id: 'p1', name: 'Café direct', category_id: 'cat-cafe', is_active: true },
  { id: 'p2', name: 'Capucin', category_id: 'cat-cafe', is_active: false },
  { id: 'p3', name: 'Eau 0.5L', category_id: 'cat-eau', is_active: true },
];
const ctx = { products, categories };

describe('validateProduct', () => {
  it('returns clean values with the price in integer millimes', () => {
    const result = validateProduct({ name: '  Thé   vert ', price: '1,2', categoryId: 'cat-the', isActive: true }, ctx);
    expect(result).toEqual({
      ok: true,
      values: { name: 'Thé vert', price_millimes: 1200, category_id: 'cat-the', is_active: true },
    });
    if (result.ok) expect(Number.isInteger(result.values.price_millimes)).toBe(true);
  });

  it.each([
    ['1.500', 1500],
    ['2', 2000],
    ['0.750', 750],
    ['12.25 DT', 12250],
    ['10000', PRICE_MAX_MILLIMES],
  ])('parses the price %s as %i millimes', (price, millimes) => {
    const result = validateProduct({ name: 'Nouveau', price, categoryId: 'cat-cafe', isActive: true }, ctx);
    expect(result.ok && result.values.price_millimes).toBe(millimes);
  });

  it('requires a name, a price and a category', () => {
    const result = validateProduct({ name: ' ', price: '', categoryId: null, isActive: true }, ctx);
    expect(result).toEqual({
      ok: false,
      errors: {
        name: 'Saisissez le nom du produit.',
        price: 'Saisissez le prix.',
        categoryId: 'Choisissez une catégorie.',
      },
    });
  });

  it.each([
    ['abc', 'Prix invalide'],
    ['1.2345', 'Prix invalide'],
    ['-1', 'Prix invalide'],
    ['0', 'supérieur à 0'],
    ['0.000', 'supérieur à 0'],
    ['10000.001', 'dépasser'],
  ])('refuses the price %s', (price, message) => {
    const result = validateProduct({ name: 'Nouveau', price, categoryId: 'cat-cafe', isActive: true }, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.price).toContain(message);
  });

  it('refuses a duplicate name (case-insensitive) but allows keeping its own name', () => {
    const dup = validateProduct({ name: 'café DIRECT', price: '1', categoryId: 'cat-cafe', isActive: true }, ctx);
    expect(!dup.ok && dup.errors.name).toBe('Un produit porte déjà ce nom.');
    const self = validateProduct(
      { name: 'Café direct', price: '1.600', categoryId: 'cat-cafe', isActive: true },
      { ...ctx, editingId: 'p1' },
    );
    expect(self.ok).toBe(true);
  });

  it('refuses a too long name and an unknown category', () => {
    const result = validateProduct(
      { name: 'x'.repeat(81), price: '1', categoryId: 'cat-unknown', isActive: true },
      ctx,
    );
    expect(!result.ok && result.errors).toEqual({
      name: 'Le nom ne doit pas dépasser 80 caractères.',
      categoryId: 'Catégorie introuvable.',
    });
  });
});

describe('validateCategory', () => {
  it('accepts and cleans a new name', () => {
    expect(validateCategory({ name: '  Jus  frais ' }, { categories })).toEqual({
      ok: true,
      values: { name: 'Jus frais' },
    });
  });

  it('refuses blank, too long and duplicate names', () => {
    expect(validateCategory({ name: '   ' }, { categories })).toEqual({
      ok: false,
      errors: { name: 'Saisissez le nom de la catégorie.' },
    });
    expect(validateCategory({ name: 'x'.repeat(51) }, { categories }).ok).toBe(false);
    expect(validateCategory({ name: 'eau' }, { categories })).toEqual({
      ok: false,
      errors: { name: 'Une catégorie porte déjà ce nom.' },
    });
    expect(validateCategory({ name: 'Eau' }, { categories, editingId: 'cat-eau' }).ok).toBe(true);
  });
});

describe('helpers', () => {
  it('cleans names', () => {
    expect(cleanName('  a   b  ')).toBe('a b');
  });

  it('formats a stored price for editing without floating point', () => {
    expect(priceInputFromMillimes(1500)).toBe('1.500');
    expect(priceInputFromMillimes(12050)).toBe('12.050');
    expect(priceInputFromMillimes(1234500)).toBe('1234.500');
  });

  it('filters by search (accent-insensitive), category and active state', () => {
    const all = { search: '', categoryId: null, showInactive: true };
    expect(filterProducts(products, all)).toHaveLength(3);
    expect(filterProducts(products, { ...all, search: 'cafe' }).map((p) => p.id)).toEqual(['p1']);
    expect(filterProducts(products, { ...all, categoryId: 'cat-cafe' }).map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(filterProducts(products, { ...all, showInactive: false }).map((p) => p.id)).toEqual(['p1', 'p3']);
  });

  it('sorts categories by position then name and computes the next position', () => {
    const sorted = sortCategories([
      { name: 'B', sort_order: 2 },
      { name: 'A', sort_order: 2 },
      { name: 'Z', sort_order: 0 },
    ]);
    expect(sorted.map((c) => c.name)).toEqual(['Z', 'A', 'B']);
    expect(nextSortOrder(categories)).toBe(5);
    expect(nextSortOrder([])).toBe(1);
  });

  it('counts products per category', () => {
    const counts = countProductsByCategory(products);
    expect(counts.get('cat-cafe')).toBe(2);
    expect(counts.get('cat-the')).toBeUndefined();
  });
});

describe('catalogErrorMessage', () => {
  it('explains duplicates', () => {
    expect(catalogErrorMessage({ code: '23505' }, 'createProduct')).toBe(CATALOG_MESSAGES.duplicateProduct);
    expect(catalogErrorMessage({ code: '23505' }, 'updateCategory')).toBe(CATALOG_MESSAGES.duplicateCategory);
  });

  it('explains deletions refused by foreign keys (restrict and no action)', () => {
    expect(catalogErrorMessage({ code: '23001' }, 'deleteProduct')).toBe(CATALOG_MESSAGES.productHasSales);
    expect(catalogErrorMessage({ code: '23503' }, 'deleteProduct')).toBe(CATALOG_MESSAGES.productHasSales);
    expect(catalogErrorMessage({ code: '23001' }, 'deleteCategory')).toBe(CATALOG_MESSAGES.categoryHasProducts);
  });

  it('maps permission, not found, invalid and network errors', () => {
    expect(catalogErrorMessage({ code: '42501' }, 'createProduct')).toBe(CATALOG_MESSAGES.forbidden);
    expect(catalogErrorMessage({ code: 'PGRST116' }, 'deleteProduct')).toBe(CATALOG_MESSAGES.notFound);
    expect(catalogErrorMessage({ code: '23514' }, 'createProduct')).toBe(CATALOG_MESSAGES.invalid);
    expect(catalogErrorMessage(new TypeError('Failed to fetch'), 'load')).toBe(CATALOG_MESSAGES.network);
    expect(catalogErrorMessage({ message: 'TypeError: Network request failed' }, 'load')).toBe(
      CATALOG_MESSAGES.network,
    );
    expect(catalogErrorMessage(null, 'load')).toBe(CATALOG_MESSAGES.unknown);
  });
});
