import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CartSheet } from '@/components/sales/CartSheet';
import { ProductTile } from '@/components/sales/ProductTile';
import { AppText, Button, Chip, EmptyState, ErrorState, LoadingState, Notice } from '@/components/ui';
import { useCatalog } from '@/lib/catalog/useCatalog';
import { formatMillimes } from '@/lib/money';
import {
  addProduct,
  cartItemCount,
  cartTotal,
  EMPTY_CART,
  quantityInCart,
  removeLine,
  setQuantity,
  syncCartWithProducts,
  type Cart,
} from '@/lib/sales/cart';
import { itemCountLabel, saleRecordedMessage } from '@/lib/sales/messages';
import { useCheckout } from '@/lib/sales/useCheckout';
import { colors, spacing } from '@/theme';

const MAX_CONTENT_WIDTH = 960;

export default function SaleScreen() {
  const catalog = useCatalog();
  const { submit, submitting } = useCheckout();
  const { width } = useWindowDimensions();

  const [rawCart, setRawCart] = useState<Cart>(EMPTY_CART);
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // New or edited products appear when the owner comes back to this tab.
  const { refresh } = catalog;
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  // The cart always follows the latest catalog (current names and prices;
  // products deleted or deactivated meanwhile are dropped).
  const { cart, removed } = useMemo(() => syncCartWithProducts(rawCart, catalog.products), [rawCart, catalog.products]);

  const activeProducts = useMemo(() => catalog.products.filter((p) => p.is_active), [catalog.products]);
  const categoriesWithProducts = useMemo(
    () => catalog.categories.filter((c) => activeProducts.some((p) => p.category_id === c.id)),
    [catalog.categories, activeProducts],
  );
  const visibleProducts = useMemo(() => {
    const order = new Map(catalog.categories.map((c, i) => [c.id, i]));
    return activeProducts
      .filter((p) => categoryFilter === null || p.category_id === categoryFilter)
      .sort(
        (a, b) =>
          (order.get(a.category_id) ?? 0) - (order.get(b.category_id) ?? 0) ||
          a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }),
      );
  }, [activeProducts, catalog.categories, categoryFilter]);

  const contentWidth = Math.min(width, MAX_CONTENT_WIDTH) - spacing.lg * 2;
  const columns = contentWidth >= 700 ? 4 : contentWidth >= 480 ? 3 : 2;
  const tileWidth = Math.floor((contentWidth - spacing.sm * (columns - 1)) / columns);

  function updateCart(next: Cart) {
    setRawCart(next);
    setCheckoutError(null);
  }

  function add(productId: string) {
    const product = activeProducts.find((p) => p.id === productId);
    if (!product) return;
    const result = addProduct(cart, product);
    setSuccess(null);
    setNotice(result.error);
    updateCart(result.cart);
  }

  async function confirm() {
    const result = await submit(cart);
    if (result.ok) {
      setRawCart(EMPTY_CART);
      setSheetOpen(false);
      setCheckoutError(null);
      setNotice(null);
      setSuccess(saleRecordedMessage(result.sale));
      return;
    }
    if ('message' in result) setCheckoutError(result.message);
  }

  if (catalog.loading && catalog.products.length === 0) {
    return (
      <Shell>
        <LoadingState message="Chargement des produits…" />
      </Shell>
    );
  }
  if (catalog.loadError) {
    return (
      <Shell>
        <ErrorState message={catalog.loadError} onRetry={catalog.reload} />
      </Shell>
    );
  }

  const total = cartTotal(cart);
  const count = cartItemCount(cart);
  const removedNotice = removed.length > 0 ? `Retiré de la vente (plus disponible) : ${removed.join(', ')}.` : null;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <AppText variant="title" accessibilityRole="header">
            Nouvelle vente
          </AppText>
          <AppText color="textSecondary">Touchez un produit pour l’ajouter à la vente.</AppText>
        </View>

        <Notice tone="success" message={success} onDismiss={() => setSuccess(null)} />
        <Notice tone="info" message={removedNotice ?? notice} onDismiss={() => setNotice(null)} />

        {activeProducts.length === 0 ? (
          <EmptyState
            icon="cafe-outline"
            title="Aucun produit à vendre"
            message="Ajoutez vos produits dans Paramètres → Produits et catégories, ou réactivez-les."
          />
        ) : (
          <>
            {categoriesWithProducts.length > 1 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                <Chip label="Tous" selected={categoryFilter === null} onPress={() => setCategoryFilter(null)} />
                {categoriesWithProducts.map((c) => (
                  <Chip
                    key={c.id}
                    label={c.name}
                    selected={categoryFilter === c.id}
                    onPress={() => setCategoryFilter(c.id)}
                  />
                ))}
              </ScrollView>
            ) : null}
            <View style={styles.grid}>
              {visibleProducts.map((p) => (
                <ProductTile
                  key={p.id}
                  product={p}
                  width={tileWidth}
                  quantityInCart={quantityInCart(cart, p.id)}
                  onPress={() => add(p.id)}
                />
              ))}
            </View>
          </>
        )}
      </ScrollView>

      <View style={styles.bar}>
        {cart.length === 0 ? (
          <AppText color="textSecondary" style={styles.barEmpty}>
            Aucun produit dans la vente
          </AppText>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Voir la vente : ${itemCountLabel(count)}, total ${formatMillimes(total)}`}
            onPress={() => setSheetOpen(true)}
            style={styles.barSummary}>
            <AppText variant="caption" color="textSecondary">
              {itemCountLabel(count)}
            </AppText>
            <AppText variant="heading" color="primary" style={styles.amount}>
              {formatMillimes(total)}
            </AppText>
          </Pressable>
        )}
        <View style={styles.barButton}>
          <Button
            label="Voir la vente"
            icon="cart"
            onPress={() => setSheetOpen(true)}
            disabled={cart.length === 0}
            fullWidth
          />
        </View>
      </View>

      {sheetOpen ? (
        <CartSheet
          cart={cart}
          submitting={submitting}
          error={checkoutError}
          onClose={() => setSheetOpen(false)}
          onChangeQuantity={(id, q) => updateCart(setQuantity(cart, id, q))}
          onRemove={(id) => updateCart(removeLine(cart, id))}
          onClear={() => {
            updateCart(EMPTY_CART);
            setSheetOpen(false);
          }}
          onConfirm={confirm}
        />
      ) : null}
    </SafeAreaView>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView style={[styles.safe, styles.shell]} edges={['top', 'left', 'right']}>
      <AppText variant="title" accessibilityRole="header">
        Nouvelle vente
      </AppText>
      {children}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  shell: { padding: spacing.lg, gap: spacing.lg },
  content: {
    padding: spacing.lg,
    gap: spacing.lg,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  header: { gap: spacing.xs },
  chips: { gap: spacing.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  barEmpty: { flex: 1 },
  barSummary: { flex: 1 },
  barButton: { flexShrink: 0, minWidth: 170 },
  amount: { fontVariant: ['tabular-nums'] },
});
