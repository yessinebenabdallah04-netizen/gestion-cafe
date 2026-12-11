import { EmptyState, Screen } from '@/components/ui';

export default function SaleScreen() {
  return (
    <Screen title="Nouvelle vente" subtitle="Caisse">
      <EmptyState
        icon="cart-outline"
        title="Caisse bientôt disponible"
        message="La grille des produits et le panier arrivent en phase 6."
      />
    </Screen>
  );
}
