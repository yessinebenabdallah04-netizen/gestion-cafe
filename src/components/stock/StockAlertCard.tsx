import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { needsAttention, summarizeStock } from '@/lib/stock/stock';
import { colors, radius, spacing } from '@/theme';

const NAMES_SHOWN = 3;

/** Products to restock, on Accueil and Clôture; hidden when nothing needs attention. Opens Stock. */
export function StockAlertCard() {
  const { stock } = useOffline();
  const alerts = needsAttention(stock.items);
  if (alerts.length === 0) return null;

  const { low, out } = summarizeStock(stock.items);
  const counts = [
    out > 0 ? `Rupture de stock : ${out}` : null,
    low > 0 ? `Stock faible : ${low}` : null,
  ].filter(Boolean).join(' · ');
  const more = alerts.length - NAMES_SHOWN;
  const names = alerts.slice(0, NAMES_SHOWN).map((i) => i.name).join(', ') + (more > 0 ? ` et ${more} autre${more > 1 ? 's' : ''}` : '');
  const color = out > 0 ? colors.danger : colors.textSecondary;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push('/stock')}
      accessibilityLabel={`${counts}. ${names}. Voir le stock`}
      style={({ pressed }) => [styles.card, out > 0 && styles.danger, pressed && styles.pressed]}>
      <Ionicons name="cube-outline" size={22} color={color} />
      <View style={styles.flex}>
        <AppText variant="subheading" style={{ color }}>
          {counts}
        </AppText>
        <AppText variant="caption" color="textSecondary">
          {names}
        </AppText>
      </View>
      <Ionicons name="chevron-forward" size={18} color={color} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  danger: { backgroundColor: colors.dangerSoft },
  pressed: { opacity: 0.8 },
  flex: { flex: 1 },
});
