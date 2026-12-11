export type SupabaseConfig = { url: string; anonKey: string };

type Env = {
  EXPO_PUBLIC_SUPABASE_URL?: string;
  EXPO_PUBLIC_SUPABASE_ANON_KEY?: string;
};

const PLACEHOLDERS = ['your-project-ref', 'your-public-anon-key'];

/** Returns the public Supabase config, or null when missing or still a placeholder. */
export function readSupabaseConfig(env: Env): SupabaseConfig | null {
  const url = env.EXPO_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) return null;
  if (PLACEHOLDERS.some((p) => url.includes(p) || anonKey.includes(p))) return null;
  if (!/^https:\/\/\S+$/.test(url)) return null;
  if (looksLikeServiceRoleKey(anonKey)) {
    throw new Error('Clé service_role détectée : n’utilisez que la clé publique anon dans l’application.');
  }
  return { url, anonKey };
}

/** Detects a legacy JWT service_role key or a new-format secret key. */
export function looksLikeServiceRoleKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload?.role === 'service_role';
  } catch {
    return false;
  }
}
