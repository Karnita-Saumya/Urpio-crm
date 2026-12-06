import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { supabase } from '@/lib/supabase';
import type { Profile } from '@/lib/types';

/**
 * - `loading`: signed in, profile not fetched yet
 * - `ready`:   profile loaded and linked to a workspace (account)
 * - `missing`: signed in, but no profile / no workspace for this user
 * - `error`:   the profile request failed (network, server)
 */
export type ProfileStatus = 'signed-out' | 'loading' | 'ready' | 'missing' | 'error';

interface AuthState {
  /** False until the stored session has been read from the keystore. */
  ready: boolean;
  session: Session | null;
  profile: Profile | null;
  profileStatus: ProfileStatus;
  profileError: string | null;
  accountName: string | null;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

interface LoadedProfile {
  userId: string;
  profile: Profile | null;
  accountName: string | null;
  error: string | null;
}

/** The user's profile row (RLS: own row) and their account's name. */
async function fetchProfile(userId: string): Promise<LoadedProfile> {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, user_id, full_name, email, avatar_url, account_id, account_role')
    .eq('user_id', userId)
    .maybeSingle<Profile>();
  if (error) return { userId, profile: null, accountName: null, error: error.message };

  let accountName: string | null = null;
  if (data?.account_id) {
    const { data: account } = await supabase
      .from('accounts')
      .select('name')
      .eq('id', data.account_id)
      .maybeSingle<{ name: string }>();
    accountName = account?.name ?? null;
  }
  return { userId, profile: data ?? null, accountName, error: null };
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : 'Could not load your profile.';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  // Tagged with the user it belongs to, so a stale profile is never shown
  // after signing out or switching accounts.
  const [loaded, setLoaded] = useState<LoadedProfile | null>(null);

  useEffect(() => {
    let active = true;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (active) setSession(data.session);
      })
      .finally(() => {
        if (active) setReady(true);
      });

    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const userId = session?.user.id ?? null;

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetchProfile(userId)
      .then((result) => {
        if (active) setLoaded(result);
      })
      .catch((e: unknown) => {
        if (active) setLoaded({ userId, profile: null, accountName: null, error: errorMessage(e) });
      });
    return () => {
      active = false;
    };
  }, [userId]);

  const current = loaded && loaded.userId === userId ? loaded : null;
  const profileStatus: ProfileStatus = !userId
    ? 'signed-out'
    : !current
      ? 'loading'
      : current.error
        ? 'error'
        : current.profile?.account_id
          ? 'ready'
          : 'missing';

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    return { error: error ? error.message : null };
  }, []);

  const signOut = useCallback(async () => {
    // 'local' ends only this device's session; the web and other devices
    // stay signed in.
    await supabase.auth.signOut({ scope: 'local' });
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!userId) return;
    setLoaded(null); // back to 'loading' while retrying
    try {
      setLoaded(await fetchProfile(userId));
    } catch (e) {
      setLoaded({ userId, profile: null, accountName: null, error: errorMessage(e) });
    }
  }, [userId]);

  const value = useMemo<AuthState>(
    () => ({
      ready,
      session,
      profile: current?.profile ?? null,
      profileStatus,
      profileError: current?.error ?? null,
      accountName: current?.accountName ?? null,
      signIn,
      signOut,
      refreshProfile,
    }),
    [ready, session, current, profileStatus, signIn, signOut, refreshProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
