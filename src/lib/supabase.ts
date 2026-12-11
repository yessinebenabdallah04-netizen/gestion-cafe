/**
 * Supabase client. Reads only PUBLIC values from the environment
 * (EXPO_PUBLIC_*), which are embedded in the app bundle. The service_role key
 * must never be used in the app.
 *
 * The session is persisted with expo-sqlite's localStorage so the owner stays
 * signed in between launches.
 */
import 'expo-sqlite/localStorage/install';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { readSupabaseConfig } from './supabase-config';

const config = readSupabaseConfig({
  EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
  EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
});

export const isSupabaseConfigured = config !== null;

export const supabase: SupabaseClient | null = config
  ? createClient(config.url, config.anonKey, {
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
    throw new Error(
      'Supabase n’est pas configuré. Renseignez EXPO_PUBLIC_SUPABASE_URL et EXPO_PUBLIC_SUPABASE_ANON_KEY dans .env.',
    );
  }
  return supabase;
}
