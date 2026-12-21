import { useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import { StockBadge } from '@/components/stock/StockBadge';
import { AppText, Button, Card, Chip, FormSheet, TextField } from '@/components/ui';
import {
  priceInputFromMillimes,
  PRODUCT_NAME_MAX,
  validateProduct,
  type ProductFormErrors,
  type ProductValues,
} from '@/lib/catalog/validation';
import { formatMillimes, parseDinarsToMillimes } from '@/lib/money';
import { formatQuantity } from '@/lib/stock/quantity';
import type { StockItem } from '@/lib/stock/stock';
import { colors, spacing } from '@/theme';
import type { Category, Product } from '@/types/models';

import { DeleteButton } from './DeleteButton';
import { FormError } from './FormError';

type ProductFormProps = {
  visible: boolean;
  /** Product being edited, or null to create one. */
  product: Product | null;
  categories: Category[];
  products: Product[];
  /** Pre-selected category for a new product. */
  defaultCategoryId: string | null;
  onClose: () => void;
  /** Resolves with a French error message, or null on success. */
  onSubmit: (values: ProductValues) => Promise<string | null>;
  onDelete: (product: Product) => Promise<string | null>;
  /** Stock of the edited product, null when it is not tracked. */
  stock: StockItem | null;
  onManageStock: (product: Product) => void;
};

export function ProductForm({
  visible,
  product,
  categories,
  products,
  defaultCategoryId,
  onClose,
  onSubmit,
  onDelete,
  stock,
  onManageStock,
}: ProductFormProps) {
  // The parent mounts a fresh form (new key) each time it opens, so the
  // initial values come straight from the props.
  const [name, setName] = useState(product?.name ?? '');
  const [price, setPrice] = useState(product ? priceInputFromMillimes(product.price_millimes) : '');
  const [categoryId, setCategoryId] = useState<string | null>(
    product?.category_id ?? defaultCategoryId ?? categories[0]?.id ?? null,
  );
  const [isActive, setIsActive] = useState(product?.is_active ?? true);
  const [errors, setErrors] = useState<ProductFormErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const parsedPrice = parseDinarsToMillimes(price);

  async function submit() {
    if (saving) return;
    const result = validateProduct(
      { name, price, categoryId, isActive },
      { products, categories, editingId: product?.id },
    );
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setServerError(null);
    setSaving(true);
    const error = await onSubmit(result.values);
    setSaving(false);
    if (error) setServerError(error);
  }

  async function remove() {
    if (!product) return;
    setServerError(null);
    const error = await onDelete(product);
    if (error) setServerError(error);
  }

  return (
    <FormSheet visible={visible} title={product ? 'Modifier le produit' : 'Nouveau produit'} onClose={onClose}>
      <TextField
        label="Nom du produit"
        value={name}
        onChangeText={(text) => {
          setName(text);
          setErrors((e) => ({ ...e, name: undefined }));
        }}
        placeholder="Ex. : Café direct"
        maxLength={PRODUCT_NAME_MAX}
        autoCapitalize="sentences"
        returnKeyType="next"
        error={errors.name}
      />
      <TextField
        label="Prix (DT)"
        value={price}
        onChangeText={(text) => {
          setPrice(text);
          setErrors((e) => ({ ...e, price: undefined }));
        }}
        placeholder="Ex. : 1.500"
        keyboardType="decimal-pad"
        inputMode="decimal"
        returnKeyType="done"
        onSubmitEditing={submit}
        error={errors.price}
        hint={
          parsedPrice !== null && parsedPrice > 0
            ? `Prix enregistré : ${formatMillimes(parsedPrice)}`
            : '1 DT = 1000 millimes, 3 décimales au maximum.'
        }
      />
      <View style={styles.field}>
        <AppText variant="subheading">Catégorie</AppText>
        {categories.length === 0 ? (
          <AppText color="textSecondary">Créez d’abord une catégorie (onglet Catégories).</AppText>
        ) : (
          <View style={styles.chips} accessibilityRole="radiogroup">
            {categories.map((c) => (
              <Chip
                key={c.id}
                label={c.name}
                selected={c.id === categoryId}
                onPress={() => {
                  setCategoryId(c.id);
                  setErrors((e) => ({ ...e, categoryId: undefined }));
                }}
              />
            ))}
          </View>
        )}
        {errors.categoryId ? (
          <AppText variant="caption" style={styles.error} accessibilityRole="alert">
            {errors.categoryId}
          </AppText>
        ) : null}
      </View>
      <View style={styles.switchRow}>
        <View style={styles.switchText}>
          <AppText variant="subheading">Disponible à la vente</AppText>
          <AppText variant="caption" color="textSecondary">
            Un produit désactivé n’est plus proposé à la vente mais reste dans l’historique et les statistiques.
          </AppText>
        </View>
        <Switch
          accessibilityLabel="Disponible à la vente"
          value={isActive}
          onValueChange={setIsActive}
          trackColor={{ true: colors.primary, false: colors.border }}
          thumbColor={colors.surface}
        />
      </View>

      <Card tone="muted">
        <AppText variant="subheading">Stock</AppText>
        {stock?.tracking ? (
          <>
            <AppText>
              Stock disponible : {formatQuantity(stock.quantityMilli, stock.unit)} · minimum {formatQuantity(stock.minMilli, stock.unit)}
            </AppText>
            <StockBadge item={stock} />
          </>
        ) : (
          <AppText variant="caption" color="textSecondary">
            {product
              ? 'Stock non suivi : ce produit se vend sans limite.'
              : 'Le suivi du stock s’active après l’ajout du produit, en touchant ce produit dans la liste ou dans l’onglet Stock.'}
          </AppText>
        )}
        {product ? (
          <Button label="Gérer le stock" icon="cube-outline" variant="secondary" onPress={() => onManageStock(product)} fullWidth />
        ) : null}
      </Card>

      <FormError message={serverError} />

      <Button
        label={product ? 'Enregistrer' : 'Ajouter le produit'}
        icon="checkmark"
        onPress={submit}
        loading={saving}
        disabled={categories.length === 0}
        fullWidth
      />
      {product ? (
        <DeleteButton
          label="Supprimer le produit"
          confirmMessage={`Supprimer définitivement « ${product.name} » ? Un produit déjà vendu ne peut pas être supprimé : désactivez-le plutôt.`}
          onConfirm={remove}
        />
      ) : null}
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  error: { color: colors.danger },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  switchText: { flex: 1, gap: spacing.xs },
});
