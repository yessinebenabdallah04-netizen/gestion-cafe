import {
  CONFIG_MESSAGES,
  checkSupabaseConfig,
  looksLikePublicKey,
  looksLikeServiceRoleKey,
  readSupabaseConfig,
} from './supabase-config';

const jwt = (payload: object) => `x.${btoa(JSON.stringify(payload))}.y`;
const URL_OK = 'https://abc.supabase.co';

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
        EXPO_PUBLIC_SUPABASE_URL: URL_OK,
        EXPO_PUBLIC_SUPABASE_ANON_KEY: jwt({ role: 'anon' }),
      }),
    ).toEqual({ url: URL_OK, anonKey: jwt({ role: 'anon' }) });
  });

  it('refuses a service_role key', () => {
    expect(() =>
      readSupabaseConfig({
        EXPO_PUBLIC_SUPABASE_URL: URL_OK,
        EXPO_PUBLIC_SUPABASE_ANON_KEY: jwt({ role: 'service_role' }),
      }),
    ).toThrow(/service_role/);
    expect(looksLikeServiceRoleKey('sb_secret_abc')).toBe(true);
    expect(looksLikeServiceRoleKey('sb_publishable_abc')).toBe(false);
  });
});

describe('checkSupabaseConfig', () => {
  it('accepts a publishable key and trims spaces and a trailing slash', () => {
    expect(
      checkSupabaseConfig({
        EXPO_PUBLIC_SUPABASE_URL: ` ${URL_OK}/ `,
        EXPO_PUBLIC_SUPABASE_ANON_KEY: ' sb_publishable_abc123 ',
      }),
    ).toEqual({ status: 'ok', config: { url: URL_OK, anonKey: 'sb_publishable_abc123' } });
  });

  it('reports a missing value', () => {
    expect(checkSupabaseConfig({ EXPO_PUBLIC_SUPABASE_URL: URL_OK })).toEqual({
      status: 'missing',
      message: CONFIG_MESSAGES.missing,
    });
  });

  it('refuses secret keys, even with a wrong URL', () => {
    expect(
      checkSupabaseConfig({ EXPO_PUBLIC_SUPABASE_URL: 'abc', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_secret_xyz' }).status,
    ).toBe('secret_key');
  });

  it.each([
    'http://abc.supabase.co',
    'https://supabase.com/dashboard/project/abc',
    'https://abc.supabase.co/rest/v1',
    'abc.supabase.co',
  ])('refuses the URL %s', (url) => {
    expect(
      checkSupabaseConfig({ EXPO_PUBLIC_SUPABASE_URL: url, EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_abc' }).status,
    ).toBe('invalid_url');
  });

  it('refuses a key that is neither publishable nor anon', () => {
    expect(
      checkSupabaseConfig({ EXPO_PUBLIC_SUPABASE_URL: URL_OK, EXPO_PUBLIC_SUPABASE_ANON_KEY: 'hello' }).status,
    ).toBe('invalid_key');
    expect(looksLikePublicKey(jwt({ role: 'authenticated' }))).toBe(false);
    expect(looksLikePublicKey('sb_publishable_')).toBe(false);
  });
});
