import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { formatMillimes } from '@/lib/money';
import { formatQuantity } from '@/lib/stock/quantity';
import { stockStatus, type StockItem } from '@/lib/stock/stock';
import { colors, radius, spacing } from '@/theme';
import type { Product } from '@/types/models';

type ProductTileProps = {
  product: Product;
  quantityInCart: number;
  /** Stock known on this device; nothing is shown when the product is not tracked. */
  stock?: StockItem;
  width: number;
  onPress: () => void;
};

/** A product of the sale grid: one tap adds one unit. */
export function ProductTile({ product, quantityInCart, stock, width, onPress }: ProductTileProps) {
  const price = formatMillimes(product.price_millimes);
  const inCart = quantityInCart > 0;
  const status = stock?.tracking ? stockStatus(stock) : null;
  const stockText = !stock || !status ? null : status === 'out' ? 'Rupture de stock' : `Stock : ${formatQuantity(stock.quantityMilli, stock.unit)}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Ajouter ${product.name}, ${price}${inCart ? `, ${quantityInCart} dans la vente` : ''}${stockText ? `, ${stockText}` : ''}`}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, { width }, inCart && styles.tileSelected, pressed && styles.pressed]}>
      <AppText variant="subheading" numberOfLines={2} style={styles.name}>
        {product.name}
      </AppText>
      <AppText variant="subheading" color="primary">
        {price}
      </AppText>
      {stockText ? (
        <AppText
          variant="caption"
          color={status === 'out' ? 'danger' : 'textSecondary'}
          style={status === 'available' ? undefined : styles.stockAlert}>
          {stockText}
        </AppText>
      ) : null}
      {inCart ? (
        <View style={styles.badge}>
          <AppText variant="caption" style={styles.badgeText}>
            {quantityInCart}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    minHeight: 92,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  tileSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  pressed: { opacity: 0.75 },
  name: { paddingRight: spacing.xl },
  stockAlert: { fontWeight: '700' },
  badge: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    minWidth: 26,
    height: 26,
    paddingHorizontal: spacing.xs,
    borderRadius: 13,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: colors.onPrimary, fontWeight: '700' },
});
