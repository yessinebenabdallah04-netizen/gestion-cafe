import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { colors, radius } from '@/theme';

import { AppText } from './AppText';
import { Card } from './Card';

type StatCardProps = {
  label: string;
  value: string;
  icon: keyof typeof Ionicons.glyphMap;
  highlight?: boolean;
  /** Optional line under the value (e.g. the comparison with the previous period). */
  footer?: ReactNode;
};

export function StatCard({ label, value, icon, highlight = false, footer }: StatCardProps) {
  return (
    <Card tone={highlight ? 'muted' : 'default'} style={styles.card}>
      <View style={styles.iconWrap}>
        <Ionicons name={icon} size={18} color={colors.primary} />
      </View>
      <AppText variant="caption" color="textSecondary">
        {label}
      </AppText>
      <AppText variant={highlight ? 'amount' : 'heading'} accessibilityLabel={`${label} : ${value}`}>
        {value}
      </AppText>
      {footer}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { flexGrow: 1, flexBasis: '45%' },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
