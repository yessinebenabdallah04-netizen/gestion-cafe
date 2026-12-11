import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, Card, Chip, EmptyState } from '@/components/ui';
import {
  bestSellers,
  leastSellers,
  sortProducts,
  unsoldProducts,
  type ProductRow,
  type ProductSort,
} from '@/lib/stats/report';
import { colors, spacing } from '@/theme';

import { ShareRow } from './ShareRow';

const COLLAPSED_ROWS = 8;

function quantityLabel(quantity: number): string {
  return `${quantity} vendu${quantity > 1 ? 's' : ''}`;
}

/** Best and least sellers, then every product with quantity, revenue and share. */
export function ProductPerformance({ products }: { products: ProductRow[] }) {
  const [sort, setSort] = useState<ProductSort>('quantity');
  const [expanded, setExpanded] = useState(false);
  const best = useMemo(() => bestSellers(products, 1)[0] ?? null, [products]);
  const least = useMemo(() => leastSellers(products, 1)[0] ?? null, [products]);
  const unsold = useMemo(() => unsoldProducts(products), [products]);
  const sorted = useMemo(() => sortProducts(products, sort), [products, sort]);
  const visible = expanded ? sorted : sorted.slice(0, COLLAPSED_ROWS);

  if (products.length === 0) {
    return (
      <Card>
        <AppText variant="subheading">Performance des produits</AppText>
        <EmptyState
          icon="cafe-outline"
          title="Aucun produit"
          message="Ajoutez des produits dans Paramètres › Produits."
        />
      </Card>
    );
  }

  return (
    <Card>
      <AppText variant="subheading" accessibilityRole="header">
        Performance des produits
      </AppText>
      <View style={styles.highlights}>
        <Highlight
          icon="Meilleure vente"
          name={best ? best.name : 'Aucune vente'}
          detail={best ? quantityLabel(best.quantity) : 'sur cette période'}
        />
        <Highlight
          icon="Moins vendu"
          name={least ? least.name : '—'}
          detail={least ? quantityLabel(least.quantity) : ''}
          warn={least?.quantity === 0}
        />
      </View>
      {unsold.length > 0 ? (
        <AppText variant="caption" color="danger">
          {unsold.length === 1
            ? '1 produit actif n’a pas été vendu sur cette période.'
            : `${unsold.length} produits actifs n’ont pas été vendus sur cette période.`}
        </AppText>
      ) : null}
      <View style={styles.sortRow}>
        <AppText variant="caption" color="textSecondary">
          Trier par
        </AppText>
        <Chip label="Quantité" selected={sort === 'quantity'} onPress={() => setSort('quantity')} />
        <Chip label="Chiffre d’affaires" selected={sort === 'revenue'} onPress={() => setSort('revenue')} />
      </View>
      <View>
        {visible.map((p, i) => (
          <View key={p.id} style={i > 0 ? styles.separator : undefined}>
            <ShareRow
              rank={i + 1}
              name={p.active ? p.name : `${p.name} (désactivé)`}
              detail={`${p.category} · ${quantityLabel(p.quantity)}`}
              revenue={p.revenue}
              shareBp={p.shareBp}
              unsold={p.quantity === 0}
            />
          </View>
        ))}
      </View>
      {sorted.length > COLLAPSED_ROWS ? (
        <Button
          label={expanded ? 'Afficher moins' : `Afficher les ${sorted.length} produits`}
          variant="ghost"
          icon={expanded ? 'chevron-up' : 'chevron-down'}
          onPress={() => setExpanded((e) => !e)}
          fullWidth
        />
      ) : null}
    </Card>
  );
}

function Highlight({
  icon,
  name,
  detail,
  warn = false,
}: {
  icon: string;
  name: string;
  detail: string;
  warn?: boolean;
}) {
  return (
    <View style={styles.highlight} accessible accessibilityLabel={`${icon} : ${name}, ${detail}`}>
      <AppText variant="caption" color="textSecondary">
        {icon}
      </AppText>
      <AppText variant="subheading" numberOfLines={1}>
        {name}
      </AppText>
      <AppText variant="caption" color={warn ? 'danger' : 'primary'}>
        {detail}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  highlights: { flexDirection: 'row', gap: spacing.md },
  highlight: {
    flex: 1,
    minWidth: 0,
    padding: spacing.md,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    gap: 2,
  },
  sortRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap', marginTop: spacing.xs },
  separator: { borderTopWidth: 1, borderColor: colors.border },
});
