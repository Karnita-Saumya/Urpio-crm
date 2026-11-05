import { beforeEach, describe, expect, it, vi } from 'vitest';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';

const state = vi.hoisted(() => ({
  signed: true,
  conversations: [] as { id: string }[],
  existing: [] as { id: string }[],
  inserted: [] as Record<string, unknown>[],
  updated: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/voice/connection', () => ({ isSignedByPortal: async () => state.signed }));
vi.mock('@/lib/api/v1/contacts', () => ({
  ContactError: class ContactError extends Error {
    status = 400;
  },
  resolveAuditUserId: async () => 'owner-id',
  findOrCreateContact: async () => ({ id: 'contact-1', created: false }),
}));
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) =>
      table === 'conversations'
        ? {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  order: () => ({ limit: async () => ({ data: state.conversations, error: null }) }),
                }),
              }),
            }),
            insert: () => ({
              select: () => ({ single: async () => ({ data: { id: 'conv-new' }, error: null }) }),
            }),
            update: (row: Record<string, unknown>) => {
              state.updated.push(row);
              return { eq: async () => ({ error: null }) };
            },
          }
        : {
            select: () => ({
              eq: () => ({ eq: () => ({ limit: async () => ({ data: state.existing, error: null }) }) }),
            }),
            insert: async (row: Record<string, unknown>) => {
              state.inserted.push(row);
              return { error: null };
            },
          },
  }),
}));

import { POST } from './route';

const good = { phone: '+919876543210', wamid: 'wamid.1', text: 'Your demo is booked', template: 'urpio_demo_confirmed' };
const send = (body: unknown) =>
  POST(new Request('https://crm.test/x', { method: 'POST', body: JSON.stringify(body) }), {
    params: Promise.resolve({ accountId: ACCOUNT }),
  });

describe('POST /api/voice/outbound/[accountId]', () => {
  beforeEach(() => {
    state.signed = true;
    state.conversations = [{ id: 'conv-1' }];
    state.existing = [];
    state.inserted = [];
    state.updated = [];
  });

  it('refuses an unsigned request', async () => {
    state.signed = false;
    expect((await send(good)).status).toBe(401);
    expect(state.inserted).toHaveLength(0);
  });

  it('logs the template on the existing chat, as a bot message', async () => {
    expect((await send(good)).status).toBe(200);
    expect(state.inserted[0]).toMatchObject({
      conversation_id: 'conv-1',
      sender_type: 'bot',
      content_type: 'template',
      template_name: 'urpio_demo_confirmed',
      message_id: 'wamid.1',
    });
    expect(state.updated[0]).toMatchObject({ last_message_text: 'Your demo is booked' });
  });

  it('starts a chat when there is none', async () => {
    state.conversations = [];
    await send(good);
    expect(state.inserted[0]).toMatchObject({ conversation_id: 'conv-new' });
  });

  it('does not log the same wamid twice', async () => {
    state.existing = [{ id: 'm1' }];
    expect((await send(good)).status).toBe(200);
    expect(state.inserted).toHaveLength(0);
  });

  it('needs phone, wamid and text', async () => {
    expect((await send({ ...good, wamid: '' })).status).toBe(422);
    expect((await send({ ...good, phone: '123' })).status).toBe(422);
    expect((await send({ ...good, text: ' ' })).status).toBe(422);
  });
});
