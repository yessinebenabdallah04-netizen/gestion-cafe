/**
 * Supabase client. Reads only PUBLIC values from the environment
 * (EXPO_PUBLIC_*), which are embedded in the app bundle. The service_role key
 * must never be used in the app.
 *
 * The session is persisted with expo-sqlite's localStorage on Android/iOS (the
 * browser's localStorage on web) so the owner stays signed in between launches.
 */
import 'expo-sqlite/localStorage/install';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { checkSupabaseConfig } from './supabase-config';

// process.env.EXPO_PUBLIC_* must be written out in full: Expo inlines them at build time.
const check = checkSupabaseConfig({
  EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
  EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
});

export const isSupabaseConfigured = check.status === 'ok';

/** Why Supabase cannot be used (French, shown to the owner), or null when configured. */
export const supabaseConfigError: string | null = check.status === 'ok' ? null : check.message;

export const supabase: SupabaseClient | null =
  check.status === 'ok'
    ? createClient(check.config.url, check.config.anonKey, {
        auth: {
          storage: localStorage,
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
