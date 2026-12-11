import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, Card, Notice, TextField } from '@/components/ui';
import { fetchCafeName, saveCafeName } from '@/lib/closing/api';
import { CAFE_NAME_MAX, validateCafeName } from '@/lib/closing/closing';
import { closingErrorMessage } from '@/lib/closing/messages';
import { spacing } from '@/theme';

/** Café name printed on the closing reports (stored in the owner's profile). */
export function CafeNameCard() {
  const [saved, setSaved] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchCafeName().then(
      (name) => {
        if (!active) return;
        setSaved(name);
        setValue(name ?? '');
        setLoading(false);
      },
      (e: unknown) => {
        if (!active) return;
        setError(closingErrorMessage(e, 'loadName'));
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  async function onSave() {
    const invalid = validateCafeName(value);
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const name = await saveCafeName(value);
      setSaved(name);
      setValue(name ?? '');
      setSuccess(name ? 'Nom du café enregistré.' : 'Nom du café effacé.');
    } catch (e) {
      setError(closingErrorMessage(e, 'saveName'));
    } finally {
      setBusy(false);
    }
  }

  const unchanged = value.trim() === (saved ?? '');
  return (
    <Card>
      <AppText variant="subheading">Nom du café</AppText>
      <View style={styles.form}>
        <TextField
          label="Affiché sur les rapports de clôture"
          value={value}
          onChangeText={(t) => {
            setValue(t);
            setError(null);
            setSuccess(null);
          }}
          placeholder="Ex. : Café des Amis"
          maxLength={CAFE_NAME_MAX}
          editable={!loading && !busy}
          hint="Les clôtures déjà enregistrées gardent le nom du jour de leur clôture."
        />
        <Notice tone="danger" message={error} />
        <Notice tone="success" message={success} />
        <Button
          label="Enregistrer le nom"
          variant="secondary"
          icon="save-outline"
          onPress={onSave}
          loading={busy}
          disabled={loading || busy || unchanged}
          fullWidth
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
});
