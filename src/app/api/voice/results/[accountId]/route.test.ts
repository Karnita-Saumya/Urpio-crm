import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const SECRET = 'test-secret';

const state = vi.hoisted(() => ({
  connection: null as { signing_secret: string } | null,
  fields: [] as { id: string; field_name: string }[],
  callUpserts: [] as Record<string, unknown>[],
  valueUpserts: [] as Record<string, unknown>[][],
  callError: null as unknown,
  findOrCreate: vi.fn(),
}));

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'voice_connections') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: state.connection, error: null }),
            }),
          }),
        };
      }
      if (table === 'custom_fields') {
        return { select: () => ({ eq: async () => ({ data: state.fields, error: null }) }) };
      }
      if (table === 'voice_calls') {
        return {
          upsert: async (row: Record<string, unknown>) => {
            state.callUpserts.push(row);
            return { error: state.callError };
          },
        };
      }
      return {
        upsert: async (rows: Record<string, unknown>[]) => {
          state.valueUpserts.push(rows);
          return { error: null };
        },
      };
    },
  }),
}));

vi.mock('@/lib/api/v1/contacts', () => ({
  ContactError: class ContactError extends Error {
    status = 400;
  },
  resolveAuditUserId: async () => 'owner-id',
  findOrCreateContact: state.findOrCreate,
}));

import { POST } from './route';

const good = {
  call_id: '42',
  agent: 'Neha',
  called_at: '2026-11-04T10:00:00Z',
  phone: '9876543210',
  name: 'Asha',
  disposition: 'completed',
  tags: ['interested'],
  duration: '65.4',
  recording_url: 'https://voice.test/rec',
  transcript_url: 'javascript:alert(1)',
  budget: '5 lakh',
  blank: '',
};

function send(body: unknown, { secret = SECRET, accountId = ACCOUNT, signed = true } = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const headers: Record<string, string> = {};
  if (signed) {
    headers['x-markos-signature'] =
      'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
  }
  return POST(new Request('https://crm.test/x', { method: 'POST', headers, body: raw }), {
    params: Promise.resolve({ accountId }),
  });
}

describe('POST /api/voice/results/[accountId]', () => {
  beforeEach(() => {
    state.connection = { signing_secret: SECRET };
    state.fields = [];
    state.callUpserts = [];
    state.valueUpserts = [];
    state.callError = null;
    state.findOrCreate.mockReset();
    state.findOrCreate.mockResolvedValue({ id: 'contact-1', created: true });
  });

  it('rejects a missing or wrong signature and stores nothing', async () => {
    expect((await send(good, { signed: false })).status).toBe(401);
    expect((await send(good, { secret: 'other' })).status).toBe(401);
    expect(state.callUpserts).toHaveLength(0);
    expect(state.findOrCreate).not.toHaveBeenCalled();
  });

  it('answers the same for an unknown account and a malformed id', async () => {
    state.connection = null;
    expect((await send(good)).status).toBe(401);
    expect((await send(good, { accountId: 'not-a-uuid' })).status).toBe(401);
  });

  it('stores the call on the contact, under the account in the URL', async () => {
    const res = await send(good);
    expect(res.status).toBe(200);
    expect(state.findOrCreate).toHaveBeenCalledWith(expect.anything(), ACCOUNT, 'owner-id', {
      phone: '+919876543210',
      name: 'Asha',
      email: undefined,
    });
    expect(state.callUpserts[0]).toMatchObject({
      account_id: ACCOUNT,
      contact_id: 'contact-1',
      external_call_id: '42',
      disposition: 'completed',
      duration_seconds: 65,
      recording_url: 'https://voice.test/rec',
      transcript_url: null,
      results: { budget: '5 lakh' },
    });
  });

  it('copies answers only into custom fields that exist', async () => {
    state.fields = [
      { id: 'f1', field_name: ' Budget ' },
      { id: 'f2', field_name: 'City' },
    ];
    await send(good);
    expect(state.valueUpserts).toEqual([
      [{ contact_id: 'contact-1', custom_field_id: 'f1', value: '5 lakh' }],
    ]);
  });

  it('refuses an unusable phone without retry-worthy errors', async () => {
    expect((await send({ ...good, phone: '12345' })).status).toBe(422);
    expect((await send({ ...good, call_id: '' })).status).toBe(422);
    expect((await send('not json')).status).toBe(400);
  });

  it('returns 500 when storing fails, so the portal retries', async () => {
    state.callError = new Error('db down');
    expect((await send(good)).status).toBe(500);
  });
});
