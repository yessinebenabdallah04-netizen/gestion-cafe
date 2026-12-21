import Constants from 'expo-constants';
import { Link } from 'expo-router';
import { useState } from 'react';
import { View, StyleSheet } from 'react-native';

import { CafeNameCard } from '@/components/closing/CafeNameCard';
import { NotificationSettingsCard } from '@/components/notifications/NotificationSettingsCard';
import { AppText, Button, Card, Notice, Screen } from '@/components/ui';
import { BUSINESS_TIMEZONE } from '@/lib/dates';
import { CURRENCY_LABEL } from '@/lib/money';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useOffline } from '@/lib/offline/OfflineProvider';
import { movementCountLabel } from '@/lib/offline/status';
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
          <Link href="/synchronisation" asChild>
            <Button label="Synchronisation" variant="secondary" icon="sync-outline" fullWidth />
          </Link>
          <Link href="/clotures" asChild>
            <Button label="Historique des clôtures" variant="secondary" icon="time-outline" fullWidth />
          </Link>
        </View>
      </Card>
      <CafeNameCard />
      <NotificationSettingsCard />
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
      <AppText variant="caption" color="textSecondary" style={styles.version}>
        CaféManager · version {Constants.expoConfig?.version ?? '—'}
      </AppText>
    </Screen>
  );
}

function AccountCard() {
  const { session, signOut } = useAuth();
  const { summary, movementSummary } = useOffline();
  const unsynced = summary.pending + summary.rejected;
  const unsyncedMovements = movementSummary.pending;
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
          {unsynced > 0 ? (
            <Notice
              tone="danger"
              message={`${unsynced > 1 ? `${unsynced} ventes ne sont` : '1 vente n’est'} pas encore sur le serveur. Elles restent enregistrées sur cet appareil, mais ne seront envoyées qu’après une nouvelle connexion avec ce compte. Synchronisez d’abord si possible.`}
            />
          ) : null}
          {unsyncedMovements > 0 ? (
            <Notice
              tone="danger"
              message={`${movementCountLabel(unsyncedMovements, 'pending')} : envoi seulement après une nouvelle connexion avec ce compte.`}
            />
          ) : null}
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
  version: { textAlign: 'center' },
  actions: { gap: spacing.sm },
});
