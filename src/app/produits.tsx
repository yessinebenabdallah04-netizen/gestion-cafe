import { EmptyState, Screen } from '@/components/ui';

export default function ProductsScreen() {
  return (
    <Screen>
      <EmptyState
        icon="pricetags-outline"
        title="Aucun produit"
        message="La gestion des produits et catégories arrive en phase 5."
      />
    </Screen>
  );
}
