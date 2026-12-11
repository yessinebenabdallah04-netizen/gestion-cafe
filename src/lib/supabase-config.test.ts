import { looksLikeServiceRoleKey, readSupabaseConfig } from './supabase-config';

const jwt = (payload: object) => `x.${btoa(JSON.stringify(payload))}.y`;

describe('readSupabaseConfig', () => {
  it('returns null when values are missing or placeholders', () => {
    expect(readSupabaseConfig({})).toBeNull();
    expect(
      readSupabaseConfig({
        EXPO_PUBLIC_SUPABASE_URL: 'https://your-project-ref.supabase.co',
        EXPO_PUBLIC_SUPABASE_ANON_KEY: 'your-public-anon-key',
      }),
    ).toBeNull();
  });

  it('accepts a public anon key', () => {
    expect(
      readSupabaseConfig({
        EXPO_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co',
        EXPO_PUBLIC_SUPABASE_ANON_KEY: jwt({ role: 'anon' }),
      }),
    ).toEqual({ url: 'https://abc.supabase.co', anonKey: jwt({ role: 'anon' }) });
  });

  it('refuses a service_role key', () => {
    expect(() =>
      readSupabaseConfig({
        EXPO_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co',
        EXPO_PUBLIC_SUPABASE_ANON_KEY: jwt({ role: 'service_role' }),
      }),
    ).toThrow(/service_role/);
    expect(looksLikeServiceRoleKey('sb_secret_abc')).toBe(true);
    expect(looksLikeServiceRoleKey('sb_publishable_abc')).toBe(false);
  });
});
