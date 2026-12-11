/**
 * Validation of the PUBLIC Supabase configuration read from .env.
 * Only two variables are used by the app:
 *   EXPO_PUBLIC_SUPABASE_URL       https://<project-ref>.supabase.co
 *   EXPO_PUBLIC_SUPABASE_ANON_KEY  publishable key (sb_publishable_...) or legacy anon key (JWT)
 * A secret key (sb_secret_...) or a service_role key is always refused.
 */
export type SupabaseConfig = { url: string; anonKey: string };

export type SupabaseEnv = {
  EXPO_PUBLIC_SUPABASE_URL?: string;
  EXPO_PUBLIC_SUPABASE_ANON_KEY?: string;
};

export type SupabaseConfigCheck =
  | { status: 'ok'; config: SupabaseConfig }
  | { status: 'missing' | 'invalid_url' | 'invalid_key' | 'secret_key'; message: string };

const PLACEHOLDERS = ['your-project-ref', 'your-public-anon-key'];

export const CONFIG_MESSAGES = {
  missing:
    'Supabase non configuré : renseignez EXPO_PUBLIC_SUPABASE_URL et EXPO_PUBLIC_SUPABASE_ANON_KEY dans le fichier .env, puis redémarrez l’application.',
  invalid_url:
    'EXPO_PUBLIC_SUPABASE_URL est invalide : utilisez l’URL du projet, de la forme https://<projet>.supabase.co (pas l’adresse du tableau de bord).',
  invalid_key:
    'EXPO_PUBLIC_SUPABASE_ANON_KEY est invalide : copiez la clé publique (sb_publishable_… ou clé « anon »).',
  secret_key:
    'Clé secrète détectée (service_role ou sb_secret_) : n’utilisez que la clé publique anon / publishable dans l’application.',
} as const;

/** Checks the public Supabase configuration and explains what is wrong. */
export function checkSupabaseConfig(env: SupabaseEnv): SupabaseConfigCheck {
  const url = env.EXPO_PUBLIC_SUPABASE_URL?.trim().replace(/\/+$/, '');
  const anonKey = env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim();
  const fail = (status: Exclude<SupabaseConfigCheck['status'], 'ok'>): SupabaseConfigCheck => ({
    status,
    message: CONFIG_MESSAGES[status],
  });

  if (!url || !anonKey) return fail('missing');
  if (PLACEHOLDERS.some((p) => url.includes(p) || anonKey.includes(p))) return fail('missing');
  // Checked before the URL so a pasted secret is always reported as such.
  if (looksLikeServiceRoleKey(anonKey)) return fail('secret_key');
  if (!isProjectUrl(url)) return fail('invalid_url');
  if (!looksLikePublicKey(anonKey)) return fail('invalid_key');
  return { status: 'ok', config: { url, anonKey } };
}

/**
 * Returns the public Supabase config, or null when missing or still a placeholder.
 * Throws when a secret key is detected.
 */
export function readSupabaseConfig(env: SupabaseEnv): SupabaseConfig | null {
  const check = checkSupabaseConfig(env);
  if (check.status === 'ok') return check.config;
  if (check.status === 'secret_key') throw new Error(check.message);
  return null;
}

function isProjectUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.pathname !== '/' && parsed.pathname !== '') return false;
  if (parsed.search || parsed.hash || parsed.username || parsed.password) return false;
  // The dashboard address is a common mistake.
  if (parsed.hostname === 'supabase.com' || parsed.hostname.endsWith('.supabase.com')) return false;
  return parsed.hostname.includes('.');
}

function decodeJwtPayload(key: string): Record<string, unknown> | null {
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload: unknown = JSON.parse(atob(padded));
    return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Detects a legacy JWT service_role key or a new-format secret key. */
export function looksLikeServiceRoleKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  return decodeJwtPayload(key)?.role === 'service_role';
}

/** A publishable key, or a legacy JWT whose role is anon. */
export function looksLikePublicKey(key: string): boolean {
  if (key.startsWith('sb_publishable_')) return key.length > 'sb_publishable_'.length;
  return decodeJwtPayload(key)?.role === 'anon';
}
