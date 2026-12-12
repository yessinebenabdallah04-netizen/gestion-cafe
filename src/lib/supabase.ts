/**
 * Supabase client. Reads only PUBLIC values from the environment
 * (EXPO_PUBLIC_*), which are embedded in the app bundle. The service_role key
 * must never be used in the app.
 *
 * The session is persisted so the owner stays signed in between launches:
 * Android/iOS in the system's secure storage (Keystore / Keychain, see
 * auth/sessionStorage.ts), the browser's localStorage on web. The
 * expo-sqlite localStorage is kept only to move a session saved by an earlier
 * version into secure storage.
 */
import 'expo-sqlite/localStorage/install';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { createSecureSessionStorage } from './auth/sessionStorage';

import { checkSupabaseConfig } from './supabase-config';

// Readable after the first unlock (token refresh in the background on iOS) and
// never restored onto another device from a backup.
const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

// process.env.EXPO_PUBLIC_* must be written out in full: Expo inlines them at build time.
const check = checkSupabaseConfig({
  EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
  EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
});

export const isSupabaseConfigured = check.status === 'ok';

/** Why Supabase cannot be used (French, shown to the owner), or null when configured. */
export const supabaseConfigError: string | null = check.status === 'ok' ? null : check.message;

const sessionStorage =
  Platform.OS === 'web'
    ? localStorage
    : createSecureSessionStorage(
        {
          getItemAsync: (key) => SecureStore.getItemAsync(key, SECURE_OPTIONS),
          setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, SECURE_OPTIONS),
          deleteItemAsync: (key) => SecureStore.deleteItemAsync(key, SECURE_OPTIONS),
        },
        localStorage,
      );

export const supabase: SupabaseClient | null =
  check.status === 'ok'
    ? createClient(check.config.url, check.config.anonKey, {
        auth: {
          storage: sessionStorage,
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: false,
        },
      })
    : null;

export function requireSupabase(): SupabaseClient {
  if (!supabase) {
    throw new Error(supabaseConfigError ?? 'Supabase n’est pas configuré.');
  }
  return supabase;
}
