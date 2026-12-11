import { useState } from 'react';

import { AppText, Button, FormSheet, TextField } from '@/components/ui';
import { CATEGORY_NAME_MAX, validateCategory, type CategoryValues } from '@/lib/catalog/validation';
import type { Category } from '@/types/models';

import { DeleteButton } from './DeleteButton';
import { FormError } from './FormError';

type CategoryFormProps = {
  visible: boolean;
  /** Category being edited, or null to create one. */
  category: Category | null;
  categories: Category[];
  /** Number of products in the edited category. */
  productCount: number;
  onClose: () => void;
  onSubmit: (values: CategoryValues) => Promise<string | null>;
  onDelete: (category: Category) => Promise<string | null>;
};

export function CategoryForm({
  visible,
  category,
  categories,
  productCount,
  onClose,
  onSubmit,
  onDelete,
}: CategoryFormProps) {
  // The parent mounts a fresh form (new key) each time it opens.
  const [name, setName] = useState(category?.name ?? '');
  const [error, setError] = useState<string | undefined>();
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit() {
    if (saving) return;
    const result = validateCategory({ name }, { categories, editingId: category?.id });
    if (!result.ok) {
      setError(result.errors.name);
      return;
    }
    setError(undefined);
    setServerError(null);
    setSaving(true);
    const message = await onSubmit(result.values);
    setSaving(false);
    if (message) setServerError(message);
  }

  async function remove() {
    if (!category) return;
    setServerError(null);
    const message = await onDelete(category);
    if (message) setServerError(message);
  }

  return (
    <FormSheet visible={visible} title={category ? 'Modifier la catégorie' : 'Nouvelle catégorie'} onClose={onClose}>
      <TextField
        label="Nom de la catégorie"
        value={name}
        onChangeText={(text) => {
          setName(text);
          setError(undefined);
        }}
        placeholder="Ex. : Viennoiseries"
        maxLength={CATEGORY_NAME_MAX}
        autoCapitalize="sentences"
        returnKeyType="done"
        onSubmitEditing={submit}
        error={error}
      />
      {category ? (
        <AppText color="textSecondary">
          {productCount === 0
            ? 'Aucun produit dans cette catégorie.'
            : `${productCount} produit${productCount > 1 ? 's' : ''} dans cette catégorie.`}
        </AppText>
      ) : null}

      <FormError message={serverError} />

      <Button
        label={category ? 'Enregistrer' : 'Ajouter la catégorie'}
        icon="checkmark"
        onPress={submit}
        loading={saving}
        fullWidth
      />
      {category ? (
        <DeleteButton
          label="Supprimer la catégorie"
          confirmMessage={
            productCount > 0
              ? `« ${category.name} » contient ${productCount} produit${productCount > 1 ? 's' : ''} : déplacez-les ou supprimez-les avant de supprimer la catégorie.`
              : `Supprimer définitivement la catégorie « ${category.name} » ?`
          }
          onConfirm={remove}
        />
      ) : null}
    </FormSheet>
  );
}
