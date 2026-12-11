/**
 * Owner authentication state for the whole app.
 *
 * - Restores the persisted Supabase session on launch (status "loading" until done).
 * - Follows sign-in, sign-out and token refreshes through onAuthStateChange.
 * - On Android/iOS, refreshes tokens only while the app is in the foreground,
 *   as recommended by Supabase for React Native.
 */
import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';

import { supabase, supabaseConfigError } from '@/lib/supabase';

import { authErrorMessage, normalizeEmail } from './messages';

export type AuthStatus = 'loading' | 'signedIn' | 'signedOut' | 'unconfigured';

type AuthContextValue = {
  status: AuthStatus;
  session: Session | null;
  /** French explanation when Supabase is not configured, otherwise null. */
  configError: string | null;
  /** Resolves with a French error message, or null on success. */
  signIn: (email: string, password: string) => Promise<string | null>;
  /** Resolves with a French error message, or null on success. */
  signOut: () => Promise<string | null>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [restoring, setRestoring] = useState(supabase !== null);

  useEffect(() => {
    if (!supabase) return;
    const client = supabase;
    let active = true;

    client.auth
      .getSession()
      .then(({ data }) => {
        if (active) setSession(data.session);
      })
      .catch(() => {
        // An unreadable or expired stored session means the owner signs in again.
        if (active) setSession(null);
      })
      .finally(() => {
        if (active) setRestoring(false);
      });

    const { data } = client.auth.onAuthStateChange((_event, next) => {
      if (active) setSession(next);
    });

    let appStateSub: { remove: () => void } | undefined;
    if (Platform.OS !== 'web') {
      if (AppState.currentState === 'active') client.auth.startAutoRefresh();
      appStateSub = AppState.addEventListener('change', (state) => {
        if (state === 'active') client.auth.startAutoRefresh();
        else client.auth.stopAutoRefresh();
      });
    }

    return () => {
      active = false;
      data.subscription.unsubscribe();
      appStateSub?.remove();
      if (Platform.OS !== 'web') client.auth.stopAutoRefresh();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) return supabaseConfigError;
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalizeEmail(email),
        password,
      });
      if (error) return authErrorMessage(error);
      setSession(data.session);
      return null;
    } catch (error) {
      return authErrorMessage(error);
    }
  }, []);

  const signOut = useCallback(async () => {
    if (!supabase) return null;
    try {
      // "local" ends the session on this device even without a connection.
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) return authErrorMessage(error);
      setSession(null);
      return null;
    } catch (error) {
      return authErrorMessage(error);
    }
  }, []);

  const status: AuthStatus = !supabase
    ? 'unconfigured'
    : restoring
      ? 'loading'
      : session
        ? 'signedIn'
        : 'signedOut';

  const value = useMemo<AuthContextValue>(
    () => ({ status, session, configError: supabaseConfigError, signIn, signOut }),
    [status, session, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}
