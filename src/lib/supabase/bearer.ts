// ============================================================
// Bearer-token support for the server Supabase client.
//
// The website authenticates with Supabase auth cookies. The Urpio
// mobile app has no cookie jar: it holds a Supabase session and sends
// the access token as `Authorization: Bearer <jwt>`. This module lets
// the very same server code (`createClient()` → `getCurrentAccount()` →
// `requireRole()`) serve both, so a mobile user is the same Supabase
// user, in the same account, under the same RLS as on the web.
//
// Security rules (do not relax):
//   * The token is NEVER decoded or trusted locally. `auth.getUser(jwt)`
//     asks the Supabase Auth server to validate the signature, expiry
//     and that the user still exists. Anything else is a 401.
//   * PostgREST independently validates the same JWT on every query,
//     so RLS runs as that user even for routes that skip getUser().
//   * Only the `Bearer` scheme is handled here. `/api/v1/*` API keys
//     use their own helper (`requireApiKey`) and never reach this code.
//   * A request that presents a Bearer header is bearer-authenticated
//     ONLY. We never "fall back" to cookies when the token is bad —
//     that would let a stale cookie mask a rejected token.
//   * No CSRF exposure: browsers cannot attach a custom Authorization
//     header cross-site without a CORS preflight, which these routes
//     do not answer.
// ============================================================

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/** A real Supabase access token is well under 2 KB; cap abuse. */
const MAX_TOKEN_LENGTH = 4096;

const BEARER_RE = /^\s*bearer\s+(\S+)\s*$/i;

/**
 * Pull the token out of an `Authorization` header value.
 *
 * Returns:
 *   - `null` when the header is absent or uses another scheme
 *     (caller should use the cookie path);
 *   - `''` when the Bearer scheme is used but the token is unusable
 *     (empty, oversized) — the caller must treat the request as
 *     bearer-authenticated and reject it, NOT fall back to cookies;
 *   - the token string otherwise.
 */
export function extractBearerToken(header: string | null | undefined): string | null {
  if (typeof header !== 'string') return null;
  if (!/^\s*bearer\b/i.test(header)) return null;
  const match = BEARER_RE.exec(header);
  if (!match) return '';
  const token = match[1];
  if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) return '';
  return token;
}

/**
 * Build a Supabase client that acts as the bearer's user.
 *
 * `auth.getUser()` is wrapped so that a call with no argument validates
 * THIS request's token against the Auth server (the cookie client does
 * the equivalent from its cookie). Existing call sites — dozens of
 * `supabase.auth.getUser()` — therefore work unchanged. An empty token
 * is passed through as-is so the Auth server rejects it.
 */
export function createBearerClient(token: string): SupabaseClient {
  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
    },
  );

  const getUser = client.auth.getUser.bind(client.auth);
  client.auth.getUser = ((jwt?: string) =>
    getUser(jwt ?? token)) as typeof client.auth.getUser;

  return client;
}
