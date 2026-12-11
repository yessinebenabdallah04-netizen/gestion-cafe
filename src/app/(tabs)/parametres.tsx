import { Link } from 'expo-router';
import { useState } from 'react';
import { View, StyleSheet } from 'react-native';

import { CafeNameCard } from '@/components/closing/CafeNameCard';
import { AppText, Button, Card, Screen } from '@/components/ui';
import { BUSINESS_TIMEZONE } from '@/lib/dates';
import { CURRENCY_LABEL } from '@/lib/money';
import { useAuth } from '@/lib/auth/AuthProvider';
import { isSupabaseConfigured } from '@/lib/supabase';
import { spacing } from '@/theme';

export default function SettingsScreen() {
  return (
    <Screen title="Paramètres">
      <AccountCard />
      <Card>
        <AppText variant="subheading">Gestion</AppText>
        <View style={styles.actions}>
          <Link href="/produits" asChild>
            <Button label="Produits et catégories" variant="secondary" icon="pricetags-outline" fullWidth />
          </Link>
          <Link href="/cloture" asChild>
            <Button label="Clôture de la journée" variant="secondary" icon="lock-closed-outline" fullWidth />
          </Link>
          <Link href="/clotures" asChild>
            <Button label="Historique des clôtures" variant="secondary" icon="time-outline" fullWidth />
          </Link>
        </View>
      </Card>
      <CafeNameCard />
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

function AccountCard() {
  const { session, signOut } = useAuth();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onConfirm() {
    setBusy(true);
    setError(null);
    const message = await signOut();
    // On success the navigator returns to the login screen and this card unmounts.
    if (message) {
      setError(message);
      setBusy(false);
    }
  }

  return (
    <Card>
      <AppText variant="subheading">Compte</AppText>
      <AppText color="textSecondary">Connecté en tant que {session?.user.email ?? 'propriétaire'}</AppText>
      {confirming ? (
        <View style={styles.actions}>
          <AppText>Se déconnecter de cet appareil ?</AppText>
          <Button
            label="Confirmer la déconnexion"
            variant="danger"
            icon="log-out-outline"
            onPress={onConfirm}
            loading={busy}
            fullWidth
          />
          <Button label="Annuler" variant="ghost" onPress={() => setConfirming(false)} disabled={busy} fullWidth />
        </View>
      ) : (
        <Button
          label="Se déconnecter"
          variant="ghost"
          icon="log-out-outline"
          onPress={() => setConfirming(true)}
          fullWidth
        />
      )}
      {error ? (
        <AppText color="danger" accessibilityRole="alert">
          {error}
        </AppText>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.sm },
});
