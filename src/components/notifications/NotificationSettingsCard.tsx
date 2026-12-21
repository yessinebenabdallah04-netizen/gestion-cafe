import { useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import { AppText, Button, Card, Notice } from '@/components/ui';
import { CLOSING_STEP_MINUTES, formatMinutes, shiftMinutes, type NotificationPrefs } from '@/lib/notifications/prefs';
import { useNotifications } from '@/lib/notifications/NotificationsProvider';
import { colors, spacing } from '@/theme';

const DENIED_MESSAGE =
  'Les notifications ne sont pas autorisées pour CaféManager. Vous pouvez les autoriser dans les réglages du téléphone, puis revenir ici.';

/** Paramètres → Notifications (Phase 11). */
export function NotificationSettingsCard() {
  const n = useNotifications();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'danger' | 'info'; text: string } | null>(null);

  async function change(patch: Partial<NotificationPrefs>) {
    setBusy(true);
    setMessage(null);
    try {
      const result = await n.update(patch);
      if (result && !result.ok) {
        setMessage(
          result.reason === 'unavailable'
            ? { tone: 'info', text: 'Les notifications ne sont pas disponibles sur cet appareil.' }
            : { tone: 'danger', text: DENIED_MESSAGE },
        );
      }
    } catch {
      setMessage({ tone: 'danger', text: 'Le réglage n’a pas pu être enregistré sur cet appareil. Réessayez.' });
    } finally {
      setBusy(false);
    }
  }

  if (!n.available) {
    return (
      <Card>
        <AppText variant="subheading">Notifications</AppText>
        <AppText color="textSecondary">
          Les notifications et rappels fonctionnent dans l’application Android ou iOS, pas dans le navigateur.
        </AppText>
      </Card>
    );
  }

  const { prefs } = n;
  const on = prefs.enabled;
  const revoked = on && n.permission === 'notGranted';
  const disabled = busy || !n.loaded;

  return (
    <Card>
      <AppText variant="subheading">Notifications</AppText>
      {!on ? (
        <AppText color="textSecondary">
          Recevez un message quand des ventes enregistrées hors ligne ont été synchronisées, quand une vente demande votre
          attention, quand un stock devient faible, et un rappel pour la clôture du jour. Rien n’est envoyé à l’extérieur : les rappels sont préparés sur
          ce téléphone. L’autorisation du téléphone vous sera demandée une seule fois.
        </AppText>
      ) : null}

      <Row
        label="Notifications globales"
        hint={on ? 'Activées sur ce téléphone' : 'Désactivées'}
        value={on}
        disabled={disabled}
        onChange={(v) => void change({ enabled: v })}
      />

      {revoked ? <Notice tone="danger" message={DENIED_MESSAGE} /> : null}
      {message ? <Notice tone={message.tone} message={message.text} onDismiss={() => setMessage(null)} /> : null}
      {revoked || message?.tone === 'danger' ? (
        <Button label="Ouvrir les réglages du téléphone" variant="secondary" icon="settings-outline" onPress={n.openSystemSettings} fullWidth />
      ) : null}

      {on ? (
        <View style={styles.group}>
          <Row
            label="Notifications de synchronisation"
            hint="Ventes synchronisées après une attente, ventes à vérifier (Action requise)"
            value={prefs.sync}
            disabled={disabled}
            onChange={(v) => void change({ sync: v })}
          />
          <Row
            label="Alertes de stock"
            hint="Un message quand un produit suivi passe en stock faible ou en rupture"
            value={prefs.stock}
            disabled={disabled}
            onChange={(v) => void change({ stock: v })}
          />
          <Row
            label="Rappels de ventes en attente"
            hint="Un rappel si des ventes attendent depuis plus de 2 heures"
            value={prefs.pendingReminder}
            disabled={disabled}
            onChange={(v) => void change({ pendingReminder: v })}
          />
          <Row
            label="Rappel de clôture journalière"
            hint="Chaque jour à l’heure choisie (heure de Tunis), sauf si la journée est déjà clôturée"
            value={prefs.closingReminder}
            disabled={disabled}
            onChange={(v) => void change({ closingReminder: v })}
          />
          {prefs.closingReminder ? (
            <View style={styles.timeRow}>
              <AppText style={styles.flex}>Heure du rappel de clôture</AppText>
              <Button
                label="−"
                variant="secondary"
                accessibilityLabel={`Avancer de ${CLOSING_STEP_MINUTES} minutes`}
                onPress={() => void change({ closingMinutes: shiftMinutes(prefs.closingMinutes, -CLOSING_STEP_MINUTES) })}
                disabled={disabled}
              />
              <AppText variant="heading" style={styles.time} accessibilityLabel={`Heure du rappel : ${formatMinutes(prefs.closingMinutes)}`}>
                {formatMinutes(prefs.closingMinutes)}
              </AppText>
              <Button
                label="+"
                variant="secondary"
                accessibilityLabel={`Retarder de ${CLOSING_STEP_MINUTES} minutes`}
                onPress={() => void change({ closingMinutes: shiftMinutes(prefs.closingMinutes, CLOSING_STEP_MINUTES) })}
                disabled={disabled}
              />
            </View>
          ) : null}
          <AppText variant="caption" color="textSecondary">
            Le rappel ne clôture jamais la journée : il ouvre l’écran Clôture. Les rappels sont préparés pour les 7 prochains
            jours et renouvelés à chaque ouverture de l’application.
          </AppText>
        </View>
      ) : null}
    </Card>
  );
}

function Row(props: { label: string; hint: string; value: boolean; disabled: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.row}>
      <View style={styles.flex}>
        <AppText variant="subheading">{props.label}</AppText>
        <AppText variant="caption" color="textSecondary">
          {props.hint}
        </AppText>
      </View>
      <Switch
        accessibilityLabel={props.label}
        value={props.value}
        onValueChange={props.onChange}
        disabled={props.disabled}
        trackColor={{ true: colors.primary, false: colors.border }}
        thumbColor={colors.surface}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  flex: { flex: 1 },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  time: { minWidth: 64, textAlign: 'center', fontVariant: ['tabular-nums'] },
});
