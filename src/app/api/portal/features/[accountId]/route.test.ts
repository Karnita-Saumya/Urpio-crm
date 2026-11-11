import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const SECRET = 'test-secret';

const state = vi.hoisted(() => ({
  connection: null as { signing_secret: string } | null,
  upserts: [] as Record<string, unknown>[],
  upsertError: null as unknown,
}));

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) =>
      table === 'voice_connections'
        ? {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: state.connection, error: null }) }),
            }),
          }
        : {
            upsert: async (row: Record<string, unknown>) => {
              state.upserts.push(row);
              return { error: state.upsertError };
            },
          },
  }),
}));

import { POST } from './route';

const good = () => ({ whatsapp: true, imart: false, issued_at: new Date().toISOString() });

function send(body: unknown, secret = SECRET) {
  const raw = JSON.stringify(body);
  const signature = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
  return POST(
    new Request('https://crm.test/x', {
      method: 'POST',
      headers: { 'x-markos-signature': signature },
      body: raw,
    }),
    { params: Promise.resolve({ accountId: ACCOUNT }) },
  );
}

describe('POST /api/portal/features/[accountId]', () => {
  beforeEach(() => {
    state.connection = { signing_secret: SECRET };
    state.upserts = [];
    state.upsertError = null;
  });

  it('saves the add-ons for the account in the URL', async () => {
    const res = await send(good());
    expect(res.status).toBe(200);
    expect(state.upserts[0]).toMatchObject({ account_id: ACCOUNT, whatsapp: true, imart: false });
  });

  it('rejects a wrong signature or unknown account', async () => {
    expect((await send(good(), 'other')).status).toBe(401);
    state.connection = null;
    expect((await send(good())).status).toBe(401);
    expect(state.upserts).toHaveLength(0);
  });

  it('rejects non-boolean values and old bodies', async () => {
    expect((await send({ ...good(), whatsapp: 'yes' })).status).toBe(422);
    const old = new Date(Date.now() - 10 * 60_000).toISOString();
    expect((await send({ ...good(), issued_at: old })).status).toBe(422);
    expect((await send({ whatsapp: true, imart: true })).status).toBe(422);
    expect(state.upserts).toHaveLength(0);
  });

  it('returns 500 when saving fails, so the portal can retry', async () => {
    state.upsertError = new Error('db down');
    expect((await send(good())).status).toBe(500);
  });
});
