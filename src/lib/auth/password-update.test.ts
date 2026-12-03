import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GoTrueClient } from '@supabase/auth-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { updatePasswordAndRevokeOtherSessions } from './password-update';

const NEW_PASSWORD = 'N3w-Secret-Passw0rd!';

// ---------------------------------------------------------------------------
// 1. The helper, with a fake auth client: order, scope, failure handling.
// ---------------------------------------------------------------------------

function fakeAuth(opts: {
  updateError?: { message: string } | null;
  signOutError?: { message: string } | null;
  signOutThrows?: Error;
} = {}) {
  const calls: string[] = [];
  const auth = {
    updateUser: vi.fn(async (attrs: { password?: string }) => {
      calls.push('updateUser');
      void attrs;
      return { data: { user: null }, error: opts.updateError ?? null };
    }),
    signOut: vi.fn(async (o?: { scope?: string }) => {
      calls.push(`signOut:${o?.scope}`);
      if (opts.signOutThrows) throw opts.signOutThrows;
      return { error: opts.signOutError ?? null };
    }),
  };
  return { auth, calls };
}

type Auth = Parameters<typeof updatePasswordAndRevokeOtherSessions>[0];

describe('updatePasswordAndRevokeOtherSessions', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('sets the password, then signs out the OTHER sessions — in that order', async () => {
    const { auth, calls } = fakeAuth();

    const result = await updatePasswordAndRevokeOtherSessions(auth as unknown as Auth, NEW_PASSWORD);

    expect(result).toEqual({ ok: true, otherSessionsRevoked: true });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: NEW_PASSWORD });
    expect(calls).toEqual(['updateUser', 'signOut:others']);
  });

  it('only ever uses scope "others", which keeps the current session', async () => {
    const { auth } = fakeAuth();

    await updatePasswordAndRevokeOtherSessions(auth as unknown as Auth, NEW_PASSWORD);

    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'others' });
  });

  it('reports a failed password change and touches no session', async () => {
    const { auth, calls } = fakeAuth({ updateError: { message: 'Password is too weak' } });

    const result = await updatePasswordAndRevokeOtherSessions(auth as unknown as Auth, NEW_PASSWORD);

    expect(result).toEqual({ ok: false, error: 'Password is too weak' });
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(calls).toEqual(['updateUser']);
  });

  it('still reports success when the password changed but revocation returned an error', async () => {
    const { auth } = fakeAuth({ signOutError: { message: 'network down' } });

    const result = await updatePasswordAndRevokeOtherSessions(auth as unknown as Auth, NEW_PASSWORD);

    expect(result).toEqual({ ok: true, otherSessionsRevoked: false });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('still reports success when the password changed but revocation threw', async () => {
    const { auth } = fakeAuth({ signOutThrows: new Error('fetch failed') });

    const result = await updatePasswordAndRevokeOtherSessions(auth as unknown as Auth, NEW_PASSWORD);

    expect(result).toEqual({ ok: true, otherSessionsRevoked: false });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('never logs the password', async () => {
    const { auth } = fakeAuth({ signOutError: { message: 'network down' } });

    await updatePasswordAndRevokeOtherSessions(auth as unknown as Auth, NEW_PASSWORD);

    expect(JSON.stringify(warn.mock.calls)).not.toContain(NEW_PASSWORD);
  });
});

// ---------------------------------------------------------------------------
// 2. Against the REAL auth client (the installed @supabase/auth-js), with only
//    the network and the storage faked: the server is asked to revoke the
//    OTHER sessions, and the current session survives on this client.
// ---------------------------------------------------------------------------

const STORAGE_KEY = 'sb-test-auth-token';
const AUTH_URL = 'https://project.test/auth/v1';

function memoryStorage(initial: Record<string, string>) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const USER = {
  id: 'user-1',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'owner@example.test',
  app_metadata: {},
  user_metadata: {},
  created_at: '2026-01-01T00:00:00Z',
};

function storedSession() {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: 'current-access-token',
    refresh_token: 'current-refresh-token',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now + 3600,
    user: USER,
  };
}

function realClient(updateStatus = 200) {
  const requests: { method: string; path: string; authorization: string | null; body: unknown }[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    requests.push({
      method: init?.method ?? 'GET',
      path: url.pathname + url.search,
      authorization: headers.get('Authorization'),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    if (url.pathname.endsWith('/user') && init?.method === 'PUT') {
      return updateStatus === 200
        ? new Response(JSON.stringify(USER), { status: 200, headers: { 'Content-Type': 'application/json' } })
        : new Response(JSON.stringify({ code: 'weak_password', message: 'Password should be stronger' }), {
            status: updateStatus,
            headers: { 'Content-Type': 'application/json' },
          });
    }
    if (url.pathname.endsWith('/logout')) return new Response(null, { status: 204 });
    return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
  };

  const storage = memoryStorage({ [STORAGE_KEY]: JSON.stringify(storedSession()) });
  const client = new GoTrueClient({
    url: AUTH_URL,
    storageKey: STORAGE_KEY,
    storage,
    fetch: fetchImpl as typeof fetch,
    autoRefreshToken: false,
    persistSession: true,
    detectSessionInUrl: false,
    lock: async (_name, _timeout, fn) => fn(),
  });
  return { client, requests, storage };
}

describe('updatePasswordAndRevokeOtherSessions — with the real auth client', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('PUTs the new password, then POSTs /logout?scope=others with the current session', async () => {
    const { client, requests } = realClient();

    const result = await updatePasswordAndRevokeOtherSessions(client as unknown as Auth, NEW_PASSWORD);

    expect(result).toEqual({ ok: true, otherSessionsRevoked: true });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'PUT /auth/v1/user',
      'POST /auth/v1/logout?scope=others',
    ]);
    expect(requests[0].body).toMatchObject({ password: NEW_PASSWORD });
    expect(requests[1].authorization).toBe('Bearer current-access-token');
  });

  it('keeps the CURRENT session on this client, so the user can finish the flow', async () => {
    const { client, storage } = realClient();

    await updatePasswordAndRevokeOtherSessions(client as unknown as Auth, NEW_PASSWORD);

    expect(storage.getItem(STORAGE_KEY)).not.toBeNull();
    const { data } = await client.getSession();
    expect(data.session?.access_token).toBe('current-access-token');
    expect(data.session?.refresh_token).toBe('current-refresh-token');
  });

  it('on a rejected password, reports the error and sends no logout at all', async () => {
    const { client, requests, storage } = realClient(422);

    const result = await updatePasswordAndRevokeOtherSessions(client as unknown as Auth, NEW_PASSWORD);

    expect(result.ok).toBe(false);
    expect(requests.map((r) => r.path)).toEqual(['/auth/v1/user']);
    expect(storage.getItem(STORAGE_KEY)).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 3. The page uses the helper. (Tests here run in `node` without a DOM, so
//    the client component is pinned at the source level.)
// ---------------------------------------------------------------------------

describe('/reset-password page', () => {
  const page = readFileSync(
    join(process.cwd(), 'src', 'app', '(auth)', 'reset-password', 'page.tsx'),
    'utf8',
  )
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
    .replace(/\s+/g, ' ');

  it('changes the password through the helper, with the signed-in browser client', () => {
    expect(page).toMatch(/await updatePasswordAndRevokeOtherSessions\(supabase\.auth, password\)/);
    expect(page).not.toMatch(/\.updateUser\(/);
  });

  it('shows "done" only after a successful change, and the error otherwise', () => {
    expect(page).toMatch(
      /if \(!result\.ok\) \{ setError\(result\.error\); return; \} setStatus\("done"\);/,
    );
  });

  it('never signs the CURRENT session out', () => {
    expect(page).not.toMatch(/signOut\(/);
  });

  it('keeps the existing client-side checks before any auth call', () => {
    expect(page).toMatch(
      /if \(password !== confirmPassword\) \{ setError\(t\("passwordsMismatch"\)\); return; \}/,
    );
    expect(page).toMatch(/if \(password\.length < 6\) \{ setError\(t\("passwordTooShort"\)\); return; \}/);
  });
});
