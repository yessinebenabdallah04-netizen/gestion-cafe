import { StyleSheet, View } from 'react-native';

import { AppText, Card } from '@/components/ui';
import type { CategoryRow } from '@/lib/stats/report';
import { colors } from '@/theme';

import { ShareRow } from './ShareRow';

/** Revenue, quantity and share of revenue for every category (zeros included). */
export function CategoryPerformance({ categories }: { categories: CategoryRow[] }) {
  return (
    <Card>
      <AppText variant="subheading" accessibilityRole="header">
        Performance des catégories
      </AppText>
      {categories.length === 0 ? (
        <AppText color="textSecondary">Aucune catégorie.</AppText>
      ) : (
        <View>
          {categories.map((c, i) => (
            <View key={c.id} style={i > 0 ? styles.separator : undefined}>
              <ShareRow
                name={c.name}
                detail={`${c.quantity} article${c.quantity > 1 ? 's' : ''} vendu${c.quantity > 1 ? 's' : ''}`}
                revenue={c.revenue}
                shareBp={c.shareBp}
              />
            </View>
          ))}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  separator: { borderTopWidth: 1, borderColor: colors.border },
});
