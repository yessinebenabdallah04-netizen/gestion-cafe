import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';

import { CategoryForm } from '@/components/catalog/CategoryForm';
import { ProductForm } from '@/components/catalog/ProductForm';
import { StockSheet } from '@/components/stock/StockSheet';
import { AppText, Button, Card, Chip, EmptyState, ErrorState, LoadingState, Screen } from '@/components/ui';
import * as api from '@/lib/catalog/api';
import { useCatalog } from '@/lib/catalog/useCatalog';
import {
  countProductsByCategory,
  filterProducts,
  nextSortOrder,
  sortCategories,
  sortProducts,
  type CategoryValues,
  type ProductValues,
} from '@/lib/catalog/validation';
import { formatMillimes } from '@/lib/money';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { formatQuantity } from '@/lib/stock/quantity';
import { STATUS_LABELS, stockStatus } from '@/lib/stock/stock';
import { colors, MIN_TOUCH_SIZE, radius, spacing, typography } from '@/theme';
import type { Category, Product } from '@/types/models';

type Tab = 'products' | 'categories';
type ProductEditor = { open: boolean; product: Product | null };
type CategoryEditor = { open: boolean; category: Category | null };

export default function ProductsScreen() {
  const catalog = useCatalog();
  const { categories, products, setCategories, setProducts, run } = catalog;

  const [tab, setTab] = useState<Tab>('products');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(true);
  const [productEditor, setProductEditor] = useState<ProductEditor>({ open: false, product: null });
  const [categoryEditor, setCategoryEditor] = useState<CategoryEditor>({ open: false, category: null });
  const [stockProduct, setStockProduct] = useState<Product | null>(null);
  const { stock, refreshStock } = useOffline();
  const stockByProduct = useMemo(() => new Map(stock.items.map((i) => [i.productId, i])), [stock.items]);
  const [listError, setListError] = useState<string | null>(null);

  const categoryNames = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const productCounts = useMemo(() => countProductsByCategory(products), [products]);
  const visibleProducts = useMemo(
    () => filterProducts(products, { search, categoryId: categoryFilter, showInactive }),
    [products, search, categoryFilter, showInactive],
  );

  // ---- products -----------------------------------------------------------
  async function saveProduct(values: ProductValues) {
    const editing = productEditor.product;
    const error = editing
      ? await run(
          'updateProduct',
          () => api.updateProduct(editing.id, values),
          (saved) => setProducts((list) => sortProducts(list.map((p) => (p.id === saved.id ? saved : p)))),
        )
      : await run(
          'createProduct',
          () => api.createProduct(values),
          (saved) => setProducts((list) => sortProducts([...list, saved])),
        );
    if (!error) {
      setProductEditor({ open: false, product: null });
      void refreshStock(); // name and availability shown with the stock
    }
    return error;
  }

  /** "Café · Stock : 12 pièces · Stock faible" (tracked products only). */
  function productSubtitle(p: Product): string {
    const category = categoryNames.get(p.category_id) ?? 'Sans catégorie';
    const item = stockByProduct.get(p.id);
    if (!item?.tracking) return category;
    const status = stockStatus(item);
    return `${category} · Stock : ${formatQuantity(item.quantityMilli, item.unit)}${status === 'available' ? '' : ` · ${STATUS_LABELS[status]}`}`;
  }

  async function removeProduct(product: Product) {
    const error = await run(
      'deleteProduct',
      () => api.deleteProduct(product.id),
      () => setProducts((list) => list.filter((p) => p.id !== product.id)),
    );
    if (!error) setProductEditor({ open: false, product: null });
    return error;
  }

  // ---- categories ---------------------------------------------------------
  async function saveCategory(values: CategoryValues) {
    const editing = categoryEditor.category;
    const error = editing
      ? await run(
          'updateCategory',
          () => api.updateCategory(editing.id, values),
          (saved) => setCategories((list) => sortCategories(list.map((c) => (c.id === saved.id ? saved : c)))),
        )
      : await run(
          'createCategory',
          () => api.createCategory({ ...values, sort_order: nextSortOrder(categories) }),
          (saved) => setCategories((list) => sortCategories([...list, saved])),
        );
    if (!error) setCategoryEditor({ open: false, category: null });
    return error;
  }

  async function removeCategory(category: Category) {
    const error = await run(
      'deleteCategory',
      () => api.deleteCategory(category.id),
      () => {
        setCategories((list) => list.filter((c) => c.id !== category.id));
        if (categoryFilter === category.id) setCategoryFilter(null);
      },
    );
    if (!error) setCategoryEditor({ open: false, category: null });
    return error;
  }

  async function moveCategory(index: number, direction: -1 | 1) {
    const a = categories[index];
    const b = categories[index + direction];
    if (!a || !b) return;
    // Give the two categories distinct positions, then swap them.
    const aOrder = b.sort_order === a.sort_order ? a.sort_order + direction : b.sort_order;
    const bOrder = a.sort_order;
    setListError(null);
    const error = await run(
      'updateCategory',
      async () =>
        Promise.all([
          api.updateCategory(a.id, { sort_order: aOrder }),
          api.updateCategory(b.id, { sort_order: bOrder }),
        ]),
      (saved) => setCategories((list) => sortCategories(list.map((c) => saved.find((s) => s.id === c.id) ?? c))),
    );
    if (error) setListError(error);
  }

  // ---- render -------------------------------------------------------------
  if (catalog.loading && categories.length === 0 && products.length === 0) {
    return (
      <Screen>
        <LoadingState message="Chargement des produits…" />
      </Screen>
    );
  }
  if (catalog.loadError) {
    return (
      <Screen>
        <ErrorState message={catalog.loadError} onRetry={catalog.reload} />
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={styles.tabs} accessibilityRole="tablist">
        <TabButton
          label={`Produits (${products.length})`}
          selected={tab === 'products'}
          onPress={() => setTab('products')}
        />
        <TabButton
          label={`Catégories (${categories.length})`}
          selected={tab === 'categories'}
          onPress={() => setTab('categories')}
        />
      </View>

      {tab === 'products' ? (
        <>
          <Button
            label="Ajouter un produit"
            icon="add"
            onPress={() => setProductEditor({ open: true, product: null })}
            disabled={categories.length === 0}
            fullWidth
          />
          {categories.length === 0 ? (
            <AppText color="textSecondary">Créez d’abord une catégorie dans l’onglet Catégories.</AppText>
          ) : null}

          <View style={styles.search}>
            <Ionicons name="search" size={20} color={colors.textSecondary} />
            <TextInput
              accessibilityLabel="Rechercher un produit"
              value={search}
              onChangeText={setSearch}
              placeholder="Rechercher un produit"
              placeholderTextColor={colors.textMuted}
              autoCorrect={false}
              style={styles.searchInput}
            />
            {search ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Effacer la recherche"
                onPress={() => setSearch('')}>
                <Ionicons name="close-circle" size={20} color={colors.textSecondary} />
              </Pressable>
            ) : null}
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            <Chip label="Toutes" selected={categoryFilter === null} onPress={() => setCategoryFilter(null)} />
            {categories.map((c) => (
              <Chip
                key={c.id}
                label={c.name}
                selected={categoryFilter === c.id}
                onPress={() => setCategoryFilter(c.id)}
              />
            ))}
          </ScrollView>

          <View style={styles.switchRow}>
            <AppText color="textSecondary" style={styles.flex}>
              Afficher les produits désactivés
            </AppText>
            <Switch
              accessibilityLabel="Afficher les produits désactivés"
              value={showInactive}
              onValueChange={setShowInactive}
              trackColor={{ true: colors.primary, false: colors.border }}
              thumbColor={colors.surface}
            />
          </View>

          {products.length === 0 ? (
            <EmptyState
              icon="cafe-outline"
              title="Aucun produit"
              message="Ajoutez votre premier produit avec son prix et sa catégorie."
            />
          ) : visibleProducts.length === 0 ? (
            <EmptyState
              icon="search-outline"
              title="Aucun résultat"
              message="Aucun produit ne correspond à ces filtres."
            />
          ) : (
            <Card style={styles.list}>
              {visibleProducts.map((p, i) => (
                <Row
                  key={p.id}
                  first={i === 0}
                  title={p.name}
                  subtitle={productSubtitle(p)}
                  value={formatMillimes(p.price_millimes)}
                  badge={p.is_active ? undefined : 'Désactivé'}
                  muted={!p.is_active}
                  onPress={() => setProductEditor({ open: true, product: p })}
                />
              ))}
            </Card>
          )}
        </>
      ) : (
        <>
          <Button
            label="Ajouter une catégorie"
            icon="add"
            onPress={() => setCategoryEditor({ open: true, category: null })}
            fullWidth
          />
          {listError ? (
            <AppText style={styles.error} accessibilityRole="alert">
              {listError}
            </AppText>
          ) : null}
          {categories.length === 0 ? (
            <EmptyState
              icon="folder-open-outline"
              title="Aucune catégorie"
              message="Ajoutez une catégorie pour classer vos produits."
            />
          ) : (
            <Card style={styles.list}>
              {categories.map((c, i) => {
                const count = productCounts.get(c.id) ?? 0;
                return (
                  <Row
                    key={c.id}
                    first={i === 0}
                    title={c.name}
                    subtitle={count === 0 ? 'Aucun produit' : `${count} produit${count > 1 ? 's' : ''}`}
                    onPress={() => setCategoryEditor({ open: true, category: c })}
                    actions={
                      <View style={styles.moves}>
                        <IconButton
                          icon="chevron-up"
                          label={`Monter ${c.name}`}
                          disabled={i === 0}
                          onPress={() => moveCategory(i, -1)}
                        />
                        <IconButton
                          icon="chevron-down"
                          label={`Descendre ${c.name}`}
                          disabled={i === categories.length - 1}
                          onPress={() => moveCategory(i, 1)}
                        />
                      </View>
                    }
                  />
                );
              })}
            </Card>
          )}
        </>
      )}

      {productEditor.open ? (
        <ProductForm
          key={productEditor.product?.id ?? 'new-product'}
          visible
          product={productEditor.product}
          categories={categories}
          products={products}
          defaultCategoryId={categoryFilter}
          onClose={() => setProductEditor({ open: false, product: null })}
          onSubmit={saveProduct}
          onDelete={removeProduct}
          stock={productEditor.product ? (stockByProduct.get(productEditor.product.id) ?? null) : null}
          onManageStock={(product) => {
            setProductEditor({ open: false, product: null });
            setStockProduct(product);
          }}
        />
      ) : null}
      {stockProduct ? (
        <StockSheet key={stockProduct.id} product={stockProduct} onClose={() => setStockProduct(null)} />
      ) : null}
      {categoryEditor.open ? (
        <CategoryForm
          key={categoryEditor.category?.id ?? 'new-category'}
          visible
          category={categoryEditor.category}
          categories={categories}
          productCount={categoryEditor.category ? (productCounts.get(categoryEditor.category.id) ?? 0) : 0}
          onClose={() => setCategoryEditor({ open: false, category: null })}
          onSubmit={saveCategory}
          onDelete={removeCategory}
        />
      ) : null}
    </Screen>
  );
}

function TabButton({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.tab, selected && styles.tabSelected]}>
      <AppText variant="subheading" style={{ color: selected ? colors.onPrimary : colors.text }}>
        {label}
      </AppText>
    </Pressable>
  );
}

function IconButton({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.iconButton, disabled && styles.disabled]}>
      <Ionicons name={icon} size={22} color={colors.text} />
    </Pressable>
  );
}

function Row({
  title,
  subtitle,
  value,
  badge,
  muted,
  first,
  onPress,
  actions,
}: {
  title: string;
  subtitle: string;
  value?: string;
  badge?: string;
  muted?: boolean;
  first: boolean;
  onPress: () => void;
  actions?: ReactNode;
}) {
  return (
    <View style={[styles.row, !first && styles.rowBorder]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${subtitle}${value ? `, ${value}` : ''}${badge ? `, ${badge}` : ''}. Modifier`}
        onPress={onPress}
        style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}>
        <View style={styles.flex}>
          <AppText variant="subheading" color={muted ? 'textSecondary' : 'text'}>
            {title}
          </AppText>
          <View style={styles.subtitleRow}>
            <AppText variant="caption" color="textSecondary">
              {subtitle}
            </AppText>
            {badge ? (
              <View style={styles.badge}>
                <AppText variant="caption" color="textSecondary">
                  {badge}
                </AppText>
              </View>
            ) : null}
          </View>
        </View>
        {value ? (
          <AppText variant="subheading" color={muted ? 'textSecondary' : 'primary'} style={styles.value}>
            {value}
          </AppText>
        ) : null}
        {actions ? null : <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />}
      </Pressable>
      {actions}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  tabs: {
    flexDirection: 'row',
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    padding: spacing.xs,
    gap: spacing.xs,
  },
  tab: { flex: 1, minHeight: 44, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  tabSelected: { backgroundColor: colors.primary },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: MIN_TOUCH_SIZE,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
  },
  searchInput: { ...typography.body, flex: 1, color: colors.text, minHeight: MIN_TOUCH_SIZE },
  chips: { gap: spacing.sm },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  list: { padding: 0, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'center', paddingRight: spacing.sm },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.border },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 64,
    paddingVertical: spacing.md,
    paddingLeft: spacing.lg,
  },
  pressed: { opacity: 0.7 },
  subtitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  badge: { backgroundColor: colors.primarySoft, borderRadius: radius.pill, paddingHorizontal: spacing.sm },
  value: { fontVariant: ['tabular-nums'] },
  moves: { flexDirection: 'row' },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.3 },
  error: { color: colors.danger },
});
