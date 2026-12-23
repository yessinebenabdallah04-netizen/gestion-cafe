import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { AppText, Card, EmptyState, FormSheet, TextField } from '@/components/ui';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { outcomeMessage, type OutcomeMessage } from '@/lib/stock/outcome';
import { formatQuantity } from '@/lib/stock/quantity';
import { colors, spacing } from '@/theme';

import { PurchaseForm } from './PurchaseForm';

const SEARCH_FROM = 8;

/** New purchase: the product, then quantity and price. Works offline (saved on the device, then sent). */
export function PurchaseSheet({ onClose, onSaved }: { onClose: () => void; onSaved: (message: OutcomeMessage) => void }) {
  const { stock, recordMovement } = useOffline();
  const [productId, setProductId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const tracked = stock.items.filter((i) => i.tracking);
  const item = tracked.find((i) => i.productId === productId) ?? null;
  const visible = tracked.filter((i) => i.name.toLocaleLowerCase('fr').includes(query.trim().toLocaleLowerCase('fr')));

  return (
    <FormSheet visible title={item ? `Achat · ${item.name}` : 'Nouvel achat'} onClose={onClose}>
      {item ? (
        <PurchaseForm
          key={item.productId}
          item={item}
          onCancel={() => setProductId(null)}
          onSubmit={async (values) => {
            const result = await recordMovement(item, values);
            if (!result.ok) return result.message;
            onSaved(outcomeMessage(result, 'entry'));
            return null;
          }}
        />
      ) : tracked.length === 0 ? (
        <EmptyState
          icon="cube-outline"
          title="Aucun produit suivi"
          message="Un achat augmente le stock : activez d’abord le suivi du produit dans l’onglet Stock."
        />
      ) : (
        <>
          <AppText color="textSecondary">Quel produit avez-vous acheté ?</AppText>
          {tracked.length > SEARCH_FROM ? (
            <TextField label="Chercher un produit" value={query} onChangeText={setQuery} placeholder="Nom du produit" />
          ) : null}
          <Card style={styles.list}>
            {visible.map((i, index) => (
              <Pressable
                key={i.productId}
                accessibilityRole="button"
                accessibilityLabel={`Acheter ${i.name}, stock : ${formatQuantity(i.quantityMilli, i.unit)}`}
                onPress={() => setProductId(i.productId)}
                style={({ pressed }) => [styles.row, index > 0 && styles.border, pressed && styles.pressed]}>
                <AppText variant="subheading" style={styles.flex}>
                  {i.name}
                </AppText>
                <AppText variant="caption" color="textSecondary">
                  {formatQuantity(i.quantityMilli, i.unit)}
                </AppText>
                <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
              </Pressable>
            ))}
          </Card>
          {visible.length === 0 ? <AppText color="textSecondary">Aucun produit ne correspond.</AppText> : null}
          <AppText variant="caption" color="textSecondary">
            Seuls les produits dont le stock est suivi apparaissent ici. Activez les autres dans l’onglet Stock.
          </AppText>
        </>
      )}
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  list: { padding: 0, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, padding: spacing.md },
  border: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { opacity: 0.7 },
  flex: { flex: 1 },
});
