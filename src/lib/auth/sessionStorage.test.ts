import {
  CHUNK_SIZE,
  createSecureSessionStorage,
  secureKey,
  splitIntoChunks,
  type LegacyStorage,
  type SecureStoreLike,
} from './sessionStorage';

function fakeSecure() {
  const data = new Map<string, string>();
  const store: SecureStoreLike = {
    getItemAsync: async (k) => (data.has(k) ? data.get(k)! : null),
    setItemAsync: async (k, v) => {
      if (!/^[A-Za-z0-9._-]+$/.test(k)) throw new Error('invalid key ' + k);
      if (v.length > 2048) throw new Error('value too large');
      data.set(k, v);
    },
    deleteItemAsync: async (k) => {
      data.delete(k);
    },
  };
  return { data, store };
}

function fakeLegacy(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const store: LegacyStorage = {
    getItem: (k) => (data.has(k) ? data.get(k)! : null),
    removeItem: (k) => {
      data.delete(k);
    },
  };
  return { data, store };
}

const KEY = 'sb-abcdefghijklmnop-auth-token';
// A realistic session size (two JWT-like tokens plus user data): about 3 KB.
const SESSION = JSON.stringify({ access_token: 'a'.repeat(1400), refresh_token: 'r'.repeat(40), user: { id: 'u', email: 'x', meta: 'm'.repeat(1500) } });

describe('session storage in secure store (Android Keystore / iOS Keychain)', () => {
  it('splits a large session into secure-store sized chunks and reads it back', async () => {
    const secure = fakeSecure();
    const storage = createSecureSessionStorage(secure.store, fakeLegacy().store);
    expect(SESSION.length).toBeGreaterThan(2048);
    await storage.setItem(KEY, SESSION);
    expect(secure.data.get(`${KEY}.n`)).toBe(String(Math.ceil(SESSION.length / CHUNK_SIZE)));
    for (const [k, v] of secure.data) if (k !== `${KEY}.n`) expect(v.length).toBeLessThanOrEqual(CHUNK_SIZE);
    expect(await storage.getItem(KEY)).toBe(SESSION);
  });

  it('restores the session after a restart (a new storage object over the same secure store)', async () => {
    const secure = fakeSecure();
    await createSecureSessionStorage(secure.store, null).setItem(KEY, SESSION);
    expect(await createSecureSessionStorage(secure.store, null).getItem(KEY)).toBe(SESSION);
  });

  it('removes every chunk on sign-out', async () => {
    const secure = fakeSecure();
    const storage = createSecureSessionStorage(secure.store, null);
    await storage.setItem(KEY, SESSION);
    await storage.removeItem(KEY);
    expect(secure.data.size).toBe(0);
    expect(await storage.getItem(KEY)).toBeNull();
  });

  it('deletes leftover chunks when a refreshed session is shorter', async () => {
    const secure = fakeSecure();
    const storage = createSecureSessionStorage(secure.store, null);
    await storage.setItem(KEY, SESSION);
    await storage.setItem(KEY, 'short');
    expect([...secure.data.keys()].sort()).toEqual([`${KEY}.0`, `${KEY}.n`]);
    expect(await storage.getItem(KEY)).toBe('short');
  });

  it('treats a missing chunk (interrupted write) as signed out instead of returning a broken session', async () => {
    const secure = fakeSecure();
    const storage = createSecureSessionStorage(secure.store, null);
    await storage.setItem(KEY, SESSION);
    secure.data.delete(`${KEY}.1`);
    expect(await storage.getItem(KEY)).toBeNull();
  });

  it('moves a session from the old non-secure storage once, then deletes the old copy', async () => {
    const secure = fakeSecure();
    const legacy = fakeLegacy({ [KEY]: SESSION, other: 'kept' });
    const storage = createSecureSessionStorage(secure.store, legacy.store);
    expect(await storage.getItem(KEY)).toBe(SESSION);
    expect(legacy.data.has(KEY)).toBe(false);
    expect(legacy.data.get('other')).toBe('kept');
    expect(await createSecureSessionStorage(secure.store, legacy.store).getItem(KEY)).toBe(SESSION);
  });

  it('returns null when there is no session anywhere', async () => {
    expect(await createSecureSessionStorage(fakeSecure().store, fakeLegacy().store).getItem(KEY)).toBeNull();
  });

  it('a new sign-in also clears any old non-secure copy', async () => {
    const legacy = fakeLegacy({ [KEY]: 'old' });
    await createSecureSessionStorage(fakeSecure().store, legacy.store).setItem(KEY, SESSION);
    expect(legacy.data.has(KEY)).toBe(false);
  });

  it('makes keys acceptable to the secure store and splits correctly', () => {
    expect(secureKey('sb-x:y/z-auth-token')).toBe('sb-x_y_z-auth-token');
    expect(splitIntoChunks('')).toEqual(['']);
    expect(splitIntoChunks('abcdef', 4)).toEqual(['abcd', 'ef']);
  });
});
