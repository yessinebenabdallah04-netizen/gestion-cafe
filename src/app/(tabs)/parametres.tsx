import { Link } from 'expo-router';
import { View, StyleSheet } from 'react-native';

import { AppText, Button, Card, Screen } from '@/components/ui';
import { BUSINESS_TIMEZONE } from '@/lib/dates';
import { CURRENCY_LABEL } from '@/lib/money';
import { isSupabaseConfigured } from '@/lib/supabase';
import { spacing } from '@/theme';

export default function SettingsScreen() {
  return (
    <Screen title="Paramètres">
      <Card>
        <AppText variant="subheading">Gestion</AppText>
        <View style={styles.actions}>
          <Link href="/produits" asChild>
            <Button label="Produits et catégories" variant="secondary" icon="pricetags-outline" fullWidth />
          </Link>
          <Link href="/cloture" asChild>
            <Button label="Clôture de la journée" variant="secondary" icon="lock-closed-outline" fullWidth />
          </Link>
        </View>
      </Card>
      <Card tone="muted">
        <AppText variant="subheading">Préférences</AppText>
        <AppText color="textSecondary">Devise : dinar tunisien ({CURRENCY_LABEL})</AppText>
        <AppText color="textSecondary">Fuseau horaire : {BUSINESS_TIMEZONE}</AppText>
        <AppText color="textSecondary">Langue : français</AppText>
      </Card>
      <Card>
        <AppText variant="subheading">Serveur</AppText>
        <AppText color={isSupabaseConfigured ? 'primary' : 'textSecondary'}>
          {isSupabaseConfigured
            ? 'Supabase configuré'
            : 'Supabase non configuré : ajoutez vos clés publiques dans .env'}
        </AppText>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.sm },
});
