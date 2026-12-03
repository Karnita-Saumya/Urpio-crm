// ============================================================
// Set a new password, then sign out every OTHER session.
//
// Used by /reset-password, the page the recovery email (and the portal
// "set a password" path) leads to. Changing the password alone left every
// existing session alive: a stolen refresh token, or a forgotten signed-in
// browser or phone, kept working after the reset.
//
// `signOut({ scope: 'others' })` asks the Auth server to revoke all of the
// user's sessions EXCEPT the current one, and — unlike 'local' / 'global' —
// never clears the current session from this client (see auth-js
// `_signOut`). So the user who just set the password stays signed in and
// can finish the flow.
//
// Order matters: other sessions are only revoked once the password change
// has succeeded. If revocation fails, the password HAS still changed, so the
// result is still a success; the failure is reported in
// `otherSessionsRevoked` and logged (never with the password).
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

export type PasswordUpdateResult =
  | { ok: true; otherSessionsRevoked: boolean }
  | { ok: false; error: string };

type PasswordAuth = Pick<SupabaseClient['auth'], 'updateUser' | 'signOut'>;

export async function updatePasswordAndRevokeOtherSessions(
  auth: PasswordAuth,
  password: string,
): Promise<PasswordUpdateResult> {
  const { error } = await auth.updateUser({ password });
  if (error) return { ok: false, error: error.message };

  try {
    const { error: signOutError } = await auth.signOut({ scope: 'others' });
    if (signOutError) {
      console.warn(
        '[password-update] password changed, but other sessions could not be signed out:',
        signOutError.message,
      );
      return { ok: true, otherSessionsRevoked: false };
    }
  } catch (err) {
    console.warn(
      '[password-update] password changed, but other sessions could not be signed out:',
      err instanceof Error ? err.message : String(err),
    );
    return { ok: true, otherSessionsRevoked: false };
  }

  return { ok: true, otherSessionsRevoked: true };
}
