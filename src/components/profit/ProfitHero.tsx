import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { formatMillimes } from '@/lib/money';
import { PROFIT_MESSAGES } from '@/lib/profit/messages';
import { formatMargin, profitOf, type Figures } from '@/lib/profit/report';
import { formatShare } from '@/lib/stats/report';
import { colors, radius, spacing } from '@/theme';

/** Gross profit of the period, always labelled partial when a cost is missing. */
export function ProfitHero({ totals }: { totals: Figures }) {
  const p = profitOf(totals);
  const partial = p.reliability === 'partial';
  return (
    <View style={styles.hero}>
      <AppText variant="caption" style={styles.label}>
        {partial ? 'Bénéfice brut partiel' : 'Bénéfice brut'}
      </AppText>
      <AppText variant="amount" style={styles.value}>
        {p.profit !== null ? formatMillimes(p.profit) : p.reliability === 'none' ? formatMillimes(0) : 'Non calculable'}
      </AppText>
      <AppText variant="subheading" style={styles.accent}>
        Marge brute : {formatMargin(p.marginBp)}
      </AppText>
      {partial ? (
        <AppText variant="caption" style={styles.accent}>
          Calculé sur {formatShare(p.coveredBp)} des ventes seulement. {formatMillimes(p.unknownRevenue)} de ventes n’ont pas de coût connu : leur
          bénéfice n’est pas compté.
        </AppText>
      ) : p.reliability === 'unknown' ? (
        <AppText variant="caption" style={styles.accent}>
          {PROFIT_MESSAGES.unknown}
        </AppText>
      ) : null}
      <AppText variant="caption" style={styles.label}>
        {PROFIT_MESSAGES.gross}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { backgroundColor: colors.brand, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.xs },
  label: { color: colors.onBrandMuted },
  value: { color: colors.onPrimary },
  accent: { color: colors.brandAccent },
});
