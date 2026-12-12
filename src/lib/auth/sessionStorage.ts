/**
 * Where the Supabase session (access and refresh tokens) is kept.
 *
 * Android / iOS: in the system's secure storage through expo-secure-store
 * (Android Keystore-encrypted preferences, iOS Keychain). A session is larger
 * than the ~2 KB a single secure-store value should hold, so it is split into
 * chunks: `<key>.n` holds the number of chunks and `<key>.0`, `<key>.1`, … the
 * text. Nothing else is stored; passwords are never stored at all.
 *
 * Migration: earlier versions kept the session in expo-sqlite's localStorage.
 * The first read moves it into secure storage and deletes the old copy, so the
 * owner stays signed in after the update.
 *
 * Web: secure storage does not exist in a browser, so the browser's
 * localStorage is used as before.
 */

/** The subset of expo-secure-store used here (injected so it can be tested). */
export type SecureStoreLike = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

/** A synchronous key-value store (localStorage). */
export type LegacyStorage = {
  getItem(key: string): string | null;
  removeItem(key: string): void;
};

/** The storage interface the Supabase client expects. */
export type SessionStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

/** Characters per secure-store value (stays under the 2048-byte guidance). */
export const CHUNK_SIZE = 1800;

/** Secure-store keys may only contain letters, digits, ".", "-" and "_". */
export function secureKey(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]/g, '_');
}

function chunkCountKey(key: string): string {
  return `${secureKey(key)}.n`;
}

function chunkKey(key: string, index: number): string {
  return `${secureKey(key)}.${index}`;
}

export function splitIntoChunks(value: string, size = CHUNK_SIZE): string[] {
  if (value.length === 0) return [''];
  const chunks: string[] = [];
  for (let i = 0; i < value.length; i += size) chunks.push(value.slice(i, i + size));
  return chunks;
}

export function createSecureSessionStorage(secure: SecureStoreLike, legacy: LegacyStorage | null): SessionStorage {
  async function readCount(key: string): Promise<number | null> {
    const raw = await secure.getItemAsync(chunkCountKey(key));
    if (raw === null) return null;
    const count = Number(raw);
    return Number.isInteger(count) && count > 0 ? count : null;
  }

  async function deleteChunks(key: string, from: number, to: number): Promise<void> {
    for (let i = from; i < to; i++) await secure.deleteItemAsync(chunkKey(key, i));
  }

  async function write(key: string, value: string): Promise<void> {
    const previous = (await readCount(key)) ?? 0;
    const chunks = splitIntoChunks(value);
    // Invalidate first, so an interrupted write is read as "no session"
    // (sign in again) rather than as a mix of old and new chunks.
    await secure.deleteItemAsync(chunkCountKey(key));
    for (let i = 0; i < chunks.length; i++) await secure.setItemAsync(chunkKey(key, i), chunks[i]);
    await secure.setItemAsync(chunkCountKey(key), String(chunks.length));
    if (previous > chunks.length) await deleteChunks(key, chunks.length, previous);
  }

  return {
    async getItem(key) {
      const count = await readCount(key);
      if (count !== null) {
        const parts: string[] = [];
        for (let i = 0; i < count; i++) {
          const part = await secure.getItemAsync(chunkKey(key, i));
          if (part === null) return null; // incomplete: treated as signed out
          parts.push(part);
        }
        return parts.join('');
      }
      // One-time move from the old (non-secure) storage.
      const old = legacy?.getItem(key) ?? null;
      if (old === null) return null;
      await write(key, old);
      legacy?.removeItem(key);
      return old;
    },
    async setItem(key, value) {
      await write(key, value);
      legacy?.removeItem(key);
    },
    async removeItem(key) {
      const count = (await readCount(key)) ?? 0;
      await secure.deleteItemAsync(chunkCountKey(key));
      await deleteChunks(key, 0, count);
      legacy?.removeItem(key);
    },
  };
}
