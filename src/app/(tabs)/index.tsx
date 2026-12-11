import { StyleSheet, View } from 'react-native';

import { AppText, Card, EmptyState, Screen, StatCard } from '@/components/ui';
import { formatBusinessDateFr, toBusinessDate } from '@/lib/dates';
import { formatMillimes } from '@/lib/money';
import { spacing } from '@/theme';

export default function HomeScreen() {
  const today = toBusinessDate();
  // Figures are wired to real sales in Phase 7 (dashboard). Until then the
  // dashboard shows the empty-day state with zero values.
  return (
    <Screen title="CaféManager" subtitle={formatBusinessDateFr(today)}>
      <View style={styles.grid}>
        <StatCard label="Chiffre d'affaires du jour" value={formatMillimes(0)} icon="cash-outline" highlight />
      </View>
      <View style={styles.grid}>
        <StatCard label="Produits vendus" value="0" icon="cafe-outline" />
        <StatCard label="Transactions" value="0" icon="receipt-outline" />
      </View>
      <Card>
        <AppText variant="subheading">Meilleures ventes</AppText>
        <EmptyState
          icon="trending-up-outline"
          title="Aucune vente aujourd'hui"
          message="Les ventes enregistrées apparaîtront ici."
        />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
});
