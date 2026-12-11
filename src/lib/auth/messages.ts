/**
 * Login form validation and translation of Supabase Auth errors into French
 * messages for the owner. Pure functions: no Supabase import, easy to test.
 */

export type LoginForm = { email: string; password: string };
export type LoginFormErrors = Partial<Record<keyof LoginForm, string>>;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Returns one message per invalid field; an empty object means the form can be sent. */
export function validateLoginForm({ email, password }: LoginForm): LoginFormErrors {
  const errors: LoginFormErrors = {};
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) errors.email = 'Saisissez votre adresse e-mail.';
  else if (!EMAIL_PATTERN.test(cleanEmail)) errors.email = 'Adresse e-mail invalide.';
  if (!password) errors.password = 'Saisissez votre mot de passe.';
  else if (password.length < 6) errors.password = 'Le mot de passe contient au moins 6 caractères.';
  return errors;
}

export const AUTH_MESSAGES = {
  invalidCredentials: 'E-mail ou mot de passe incorrect.',
  emailNotConfirmed:
    'Ce compte n’est pas encore confirmé. Confirmez-le dans Supabase (Authentication → Users) ou via l’e-mail reçu.',
  rateLimited: 'Trop de tentatives. Patientez quelques minutes avant de réessayer.',
  banned: 'Ce compte est bloqué.',
  network: 'Connexion au serveur impossible. Vérifiez votre connexion Internet et réessayez.',
  server: 'Le serveur Supabase ne répond pas correctement. Réessayez dans un instant.',
  signOut: 'La déconnexion a échoué. Réessayez.',
  unknown: 'Une erreur inattendue est survenue. Réessayez.',
} as const;

type ErrorShape = { name?: unknown; code?: unknown; status?: unknown; message?: unknown };

/** Maps an error thrown or returned by supabase-js to a message for the owner. */
export function authErrorMessage(error: unknown): string {
  if (!error || typeof error !== 'object') return AUTH_MESSAGES.unknown;
  const { name, code, status, message } = error as ErrorShape;
  const text = typeof message === 'string' ? message.toLowerCase() : '';

  if (code === 'invalid_credentials' || text.includes('invalid login credentials')) {
    return AUTH_MESSAGES.invalidCredentials;
  }
  if (code === 'email_not_confirmed' || text.includes('email not confirmed')) {
    return AUTH_MESSAGES.emailNotConfirmed;
  }
  if (code === 'over_request_rate_limit' || status === 429) return AUTH_MESSAGES.rateLimited;
  if (code === 'user_banned') return AUTH_MESSAGES.banned;
  if (
    name === 'AuthRetryableFetchError' ||
    (name === 'TypeError' && (text.includes('fetch') || text.includes('network'))) ||
    text.includes('network request failed') ||
    text.includes('failed to fetch')
  ) {
    return AUTH_MESSAGES.network;
  }
  if (typeof status === 'number' && status >= 500) return AUTH_MESSAGES.server;
  return AUTH_MESSAGES.unknown;
}
