import Ionicons from '@expo/vector-icons/Ionicons';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, TextInput, View, type TextInputInstance } from 'react-native';

import { AppText, Button, Card, Screen } from '@/components/ui';
import { useAuth } from '@/lib/auth/AuthProvider';
import { validateLoginForm, type LoginFormErrors } from '@/lib/auth/messages';
import { colors, MIN_TOUCH_SIZE, radius, spacing, typography } from '@/theme';

export default function LoginScreen() {
  const { status, configError, signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<LoginFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const passwordRef = useRef<TextInputInstance>(null);

  const unconfigured = status === 'unconfigured';

  async function onSubmit() {
    if (submitting || unconfigured) return;
    const errors = validateLoginForm({ email, password });
    setFieldErrors(errors);
    setFormError(null);
    if (errors.email || errors.password) return;
    setSubmitting(true);
    const error = await signIn(email, password);
    // On success the navigator switches to the app and this screen unmounts.
    if (error) {
      setFormError(error);
      setSubmitting(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen title="CaféManager" subtitle="Connexion du propriétaire">
        <View style={styles.logo}>
          <Ionicons name="cafe" size={56} color={colors.primary} />
        </View>

        {unconfigured ? (
          <Card tone="muted">
            <AppText variant="subheading">Configuration requise</AppText>
            <AppText color="textSecondary" accessibilityRole="alert">
              {configError}
            </AppText>
          </Card>
        ) : null}

        <Card>
          <View style={styles.field}>
            <AppText variant="subheading" nativeID="email-label">
              Adresse e-mail
            </AppText>
            <TextInput
              accessibilityLabelledBy="email-label"
              accessibilityLabel="Adresse e-mail"
              value={email}
              onChangeText={setEmail}
              placeholder="vous@exemple.com"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="username"
              keyboardType="email-address"
              inputMode="email"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
              editable={!submitting && !unconfigured}
              style={[styles.input, fieldErrors.email ? styles.inputError : null]}
            />
            {fieldErrors.email ? <FieldError message={fieldErrors.email} /> : null}
          </View>

          <View style={styles.field}>
            <AppText variant="subheading" nativeID="password-label">
              Mot de passe
            </AppText>
            <View style={styles.passwordRow}>
              <TextInput
                ref={passwordRef}
                accessibilityLabelledBy="password-label"
                accessibilityLabel="Mot de passe"
                value={password}
                onChangeText={setPassword}
                placeholder="Votre mot de passe"
                placeholderTextColor={colors.textMuted}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="current-password"
                textContentType="password"
                returnKeyType="go"
                onSubmitEditing={onSubmit}
                editable={!submitting && !unconfigured}
                style={[styles.input, styles.passwordInput, fieldErrors.password ? styles.inputError : null]}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                onPress={() => setShowPassword((v) => !v)}
                style={styles.eye}>
                <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={22} color={colors.textSecondary} />
              </Pressable>
            </View>
            {fieldErrors.password ? <FieldError message={fieldErrors.password} /> : null}
          </View>

          {formError ? (
            <View style={styles.formError} accessibilityRole="alert" accessibilityLiveRegion="polite">
              <Ionicons name="alert-circle-outline" size={20} color={colors.danger} />
              <AppText style={styles.errorText}>{formError}</AppText>
            </View>
          ) : null}

          <Button
            label={submitting ? 'Connexion…' : 'Se connecter'}
            icon="log-in-outline"
            onPress={onSubmit}
            loading={submitting}
            disabled={unconfigured}
            fullWidth
          />
        </Card>

        <AppText variant="caption" color="textSecondary" style={styles.center}>
          Le compte propriétaire est créé dans Supabase. Votre session reste ouverte sur cet appareil jusqu’à la
          déconnexion.
        </AppText>
      </Screen>
    </KeyboardAvoidingView>
  );
}

function FieldError({ message }: { message: string }) {
  return (
    <AppText variant="caption" style={styles.errorText} accessibilityRole="alert">
      {message}
    </AppText>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.background },
  logo: { alignItems: 'center' },
  field: { gap: spacing.xs },
  input: {
    ...typography.body,
    minHeight: MIN_TOUCH_SIZE,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  inputError: { borderColor: colors.danger },
  passwordRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  passwordInput: { flex: 1 },
  eye: { width: MIN_TOUCH_SIZE, height: MIN_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center' },
  formError: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'flex-start',
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  errorText: { color: colors.danger, flexShrink: 1 },
  center: { textAlign: 'center' },
});
