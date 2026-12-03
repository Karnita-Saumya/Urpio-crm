import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  sendMessageToConversation,
  SendMessageError,
  type SendMessageParams,
} from './send-message';

// A db that explodes if touched — these tests cover the param
// validation that MUST short-circuit before any query runs.
function noDb(): SupabaseClient {
  return {
    from() {
      throw new Error('db should not be queried for invalid params');
    },
  } as unknown as SupabaseClient;
}

async function expectSendError(
  params: SendMessageParams,
  status: number,
  messageMatch?: RegExp
) {
  await expect(
    sendMessageToConversation(noDb(), 'acct-1', params)
  ).rejects.toBeInstanceOf(SendMessageError);
  await sendMessageToConversation(noDb(), 'acct-1', params).catch(
    (e: SendMessageError) => {
      expect(e.status).toBe(status);
      if (messageMatch) expect(e.message).toMatch(messageMatch);
    }
  );
}

describe('sendMessageToConversation — param validation (pre-DB)', () => {
  const base = { conversationId: 'cv-1' };

  it('requires conversation_id and message_type', async () => {
    await expectSendError({ conversationId: '', messageType: 'text' }, 400);
    await expectSendError({ conversationId: 'cv-1', messageType: '' }, 400);
  });

  it('rejects an unsupported message_type', async () => {
    await expectSendError(
      { ...base, messageType: 'carrier-pigeon' },
      400,
      /Unsupported message_type/
    );
  });

  it('requires content_text for text messages', async () => {
    await expectSendError(
      { ...base, messageType: 'text' },
      400,
      /content_text is required/
    );
  });

  it('requires template_name for template messages', async () => {
    await expectSendError(
      { ...base, messageType: 'template' },
      400,
      /template_name is required/
    );
  });

  it('requires media_url for media kinds', async () => {
    for (const kind of ['image', 'video', 'document', 'audio']) {
      await expectSendError(
        { ...base, messageType: kind },
        400,
        /media_url is required/
      );
    }
  });

  it('rejects an over-long media caption (non-audio)', async () => {
    await expectSendError(
      {
        ...base,
        messageType: 'image',
        mediaUrl: 'https://x/y.jpg',
        contentText: 'a'.repeat(1025),
      },
      400,
      /1024-character limit/
    );
  });

  it('requires a valid interactive payload for interactive messages', async () => {
    // Missing payload entirely.
    await expectSendError(
      { ...base, messageType: 'interactive' },
      400,
      /payload is required/
    );
    // Too many buttons.
    await expectSendError(
      {
        ...base,
        messageType: 'interactive',
        interactivePayload: {
          kind: 'buttons',
          body: 'Pick one',
          buttons: [
            { id: 'a', title: 'A' },
            { id: 'b', title: 'B' },
            { id: 'c', title: 'C' },
            { id: 'd', title: 'D' },
          ],
        },
      },
      400,
      /at most 3 buttons/
    );
    // Over-long button title.
    await expectSendError(
      {
        ...base,
        messageType: 'interactive',
        interactivePayload: {
          kind: 'buttons',
          body: 'Pick one',
          buttons: [{ id: 'a', title: 'x'.repeat(21) }],
        },
      },
      400,
      /20-character limit/
    );
  });

  it('allows a long "caption" on audio (audio carries none) — so it reaches the DB', async () => {
    // Audio is exempt from the caption cap, so validation passes and we
    // proceed to the conversation lookup — proven by the stub throwing.
    const spy = vi.fn(() => {
      throw new Error('reached DB');
    });
    const db = { from: spy } as unknown as SupabaseClient;
    await expect(
      sendMessageToConversation(db, 'acct-1', {
        ...base,
        messageType: 'audio',
        mediaUrl: 'https://x/y.ogg',
        contentText: 'a'.repeat(2000),
      })
    ).rejects.toThrow('reached DB');
    expect(spy).toHaveBeenCalledWith('conversations');
  });
});

describe('SendMessageError', () => {
  it('carries a machine code and an HTTP status', () => {
    const e = new SendMessageError('meta_error', 'boom', 502);
    expect(e.code).toBe('meta_error');
    expect(e.status).toBe(502);
    expect(e).toBeInstanceOf(Error);
  });
});

// ============================================================
// Full send path — what actually lands in `messages` (issue #483).
// ============================================================

const sendTemplateMessage = vi.fn(async () => ({ messageId: 'wamid.1' }));

// Stub only the senders — the module also exports INTERACTIVE_LIMITS,
// which `interactive.ts` needs for the payload validation covered above.
vi.mock('@/lib/whatsapp/meta-api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sendTextMessage: vi.fn(async () => ({ messageId: 'wamid.text' })),
  sendTemplateMessage: (...args: unknown[]) =>
    (sendTemplateMessage as unknown as (...a: unknown[]) => unknown)(...args),
  sendMediaMessage: vi.fn(async () => ({ messageId: 'wamid.media' })),
  sendInteractiveButtons: vi.fn(async () => ({ messageId: 'wamid.btn' })),
  sendInteractiveList: vi.fn(async () => ({ messageId: 'wamid.list' })),
}));

// `legacy` lets a test model a stored token in the old CBC format.
const enc = vi.hoisted(() => ({ legacy: false }));
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => v,
  encrypt: (v: string) => v,
  isLegacyFormat: () => enc.legacy,
}));

// The service-role client. Since migrations 063/064 it serves the account's
// WhatsApp config, receives the message insert, re-encrypts a legacy token,
// and (as before) pauses active flow runs. It records every call, and how many
// times it was requested at all, so tests can prove it is never reached before
// the ownership checks pass.
const admin = vi.hoisted(() => ({
  config: { id: 'cfg-1', phone_number_id: 'pn-1', access_token: 'token' } as Record<
    string,
    unknown
  > | null,
  // Where the message insert lands — set by `sendPathDb` for each test.
  captured: null as { message?: Record<string, unknown> } | null,
  invocations: 0,
  calls: [] as {
    table: string;
    op: string;
    columns?: string;
    eq: [string, unknown][];
    row?: Record<string, unknown>;
  }[],
}));

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => {
    admin.invocations += 1;
    return {
      from(table: string) {
        const call: (typeof admin.calls)[number] = { table, op: 'select', eq: [] };
        admin.calls.push(call);
        const b: Record<string, unknown> = {};
        b.select = (columns?: string) => {
          if (call.op === 'select') call.columns = columns;
          return b;
        };
        b.insert = (row: Record<string, unknown>) => {
          call.op = 'insert';
          call.row = row;
          if (table === 'messages' && admin.captured) admin.captured.message = row;
          return b;
        };
        b.update = (row: Record<string, unknown>) => {
          call.op = 'update';
          call.row = row;
          return b;
        };
        b.eq = (column: string, value: unknown) => {
          call.eq.push([column, value]);
          return b;
        };
        b.single = async () => {
          if (table === 'whatsapp_config') {
            return admin.config
              ? { data: admin.config, error: null }
              : { data: null, error: { message: 'no rows' } };
          }
          if (table === 'messages' && call.op === 'insert') {
            return { data: { id: 'msg-1' }, error: null };
          }
          return { data: null, error: null };
        };
        // Bare await — the flow-run pause and the legacy re-encryption.
        b.then = (resolve: (r: { data: null; error: null }) => unknown) =>
          resolve({ data: null, error: null });
        return b;
      },
    };
  },
}));

// Every call the CALLER's client (`db`) received: table, operation, filters.
const userCalls: { table: string; op: string; eq: [string, unknown][] }[] = [];

const applyPendingMessageStatuses = vi.hoisted(() => vi.fn(async () => []));
vi.mock('@/lib/whatsapp/message-status-sync', () => ({
  applyPendingMessageStatuses,
}));

interface CapturedWrites {
  message?: Record<string, unknown>;
  conversation?: Record<string, unknown>;
}

/**
 * Supabase fake covering the tables the send path touches. Each table
 * gets a builder that is both chainable and awaitable, so the same
 * object serves `.single()` lookups and the bare `select().eq().eq()`
 * the template resolver uses.
 */
function sendPathDb(
  templateRows: unknown[],
  captured: CapturedWrites,
  contact: Record<string, unknown> = { id: 'ct-1', phone: '+15551234567' }
): SupabaseClient {
  const conversation = {
    id: 'cv-1',
    // The contact belongs to the account under test unless the test says
    // otherwise (the send core refuses a contact from another account).
    contact: { account_id: 'acct-1', ...contact },
  };
  // The config and the message insert are served by the service-role mock
  // above (migrations 063/064); it writes the message into `captured`.
  admin.captured = captured;

  return {
    from(table: string) {
      const call = { table, op: 'select', eq: [] as [string, unknown][] };
      userCalls.push(call);
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          call.eq.push([column, value]);
          return builder;
        },
        insert: () => {
          // A signed-in client can no longer insert messages (064) — this is
          // recorded but never captured, so a regression to `db` would show.
          call.op = 'insert';
          return builder;
        },
        update: (row: Record<string, unknown>) => {
          call.op = 'update';
          if (table === 'conversations') captured.conversation = row;
          return builder;
        },
        maybeSingle: async () => ({ data: null, error: null }),
        single: async () => {
          if (table === 'conversations') {
            return { data: conversation, error: null };
          }
          // Migration 063: a signed-in client can't read the stored token.
          if (table === 'whatsapp_config') {
            return {
              data: null,
              error: { message: 'permission denied for table whatsapp_config' },
            };
          }
          // Migration 064: a signed-in client can't insert messages.
          if (table === 'messages') {
            return {
              data: null,
              error: { message: 'permission denied for table messages' },
            };
          }
          return { data: null, error: null };
        },
        // Bare-await result — only message_templates is read this way.
        then: (resolve: (r: { data: unknown[]; error: null }) => unknown) =>
          resolve({
            data: table === 'message_templates' ? templateRows : [],
            error: null,
          }),
      };
      return builder;
    },
  } as unknown as SupabaseClient;
}

const TEMPLATE_ROW = {
  id: 'tpl-1',
  user_id: 'u-1',
  name: 'order_update',
  category: 'Utility',
  language: 'en',
  body_text: 'Your order {{1}} ships on {{2}}',
  created_at: '2026-01-01T00:00:00Z',
};

describe('sendMessageToConversation — template persistence (#483)', () => {
  it('stores the substituted body when the caller sends no text', async () => {
    const captured: CapturedWrites = {};
    const result = await sendMessageToConversation(
      sendPathDb([TEMPLATE_ROW], captured),
      'acct-1',
      {
        conversationId: 'cv-1',
        messageType: 'template',
        templateName: 'order_update',
        templateParams: ['A123', 'Friday'],
      }
    );

    expect(result.whatsappMessageId).toBe('wamid.1');
    // Was NULL before the fix — the Inbox rendered an empty bubble.
    expect(captured.message?.content_text).toBe(
      'Your order A123 ships on Friday'
    );
    expect(captured.message?.template_name).toBe('order_update');
    // …and the conversation-list preview reads the body, not '[template]'.
    expect(captured.conversation?.last_message_text).toBe(
      'Your order A123 ships on Friday'
    );
  });

  it('records which teammate sent the message', async () => {
    const captured: CapturedWrites = {};
    await sendMessageToConversation(sendPathDb([TEMPLATE_ROW], captured), 'acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateMessageParams: { body: ['A1', 'Friday'] },
      senderId: 'user-42',
    });
    expect(captured.message?.sender_id).toBe('user-42');
  });

  it('leaves sender_id empty when no teammate is known', async () => {
    const captured: CapturedWrites = {};
    await sendMessageToConversation(sendPathDb([TEMPLATE_ROW], captured), 'acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateMessageParams: { body: ['A1', 'Friday'] },
    });
    expect(captured.message?.sender_id).toBeNull();
  });

  it('reads body values out of the structured params shape too', async () => {
    const captured: CapturedWrites = {};
    await sendMessageToConversation(sendPathDb([TEMPLATE_ROW], captured), 'acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateMessageParams: { body: ['B456', 'Monday'] },
    });
    expect(captured.message?.content_text).toBe(
      'Your order B456 ships on Monday'
    );
  });

  it("does not override the composer's pre-rendered text", async () => {
    const captured: CapturedWrites = {};
    await sendMessageToConversation(sendPathDb([TEMPLATE_ROW], captured), 'acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateParams: ['A123', 'Friday'],
      contentText: 'rendered by the composer',
    });
    expect(captured.message?.content_text).toBe('rendered by the composer');
  });

  it("sends the local row's language when the caller names none", async () => {
    sendTemplateMessage.mockClear();
    const captured: CapturedWrites = {};
    await sendMessageToConversation(sendPathDb([TEMPLATE_ROW], captured), 'acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateParams: ['A123', 'Friday'],
    });
    // Previously pinned to 'en_US', which matched no row and made Meta
    // reject the send as a missing translation.
    expect(
      (sendTemplateMessage.mock.calls[0] as unknown as [{ language: string }])[0]
        .language
    ).toBe('en');
  });

  it('leaves content_text null when the account has no local template row', async () => {
    const captured: CapturedWrites = {};
    await sendMessageToConversation(sendPathDb([], captured), 'acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'never_synced',
      templateParams: ['A123'],
    });
    // Nothing to render from — the bubble falls back to the template
    // name rather than inventing a body.
    expect(captured.message?.content_text).toBeNull();
    expect(captured.conversation?.last_message_text).toBe('[template]');
  });

  it('stores the header image so the Inbox can render it (#655)', async () => {
    const captured: CapturedWrites = {};
    await sendMessageToConversation(
      sendPathDb(
        [
          {
            ...TEMPLATE_ROW,
            header_type: 'image',
            header_media_url: 'https://cdn.example.com/banner.png',
          },
        ],
        captured
      ),
      'acct-1',
      {
        conversationId: 'cv-1',
        messageType: 'template',
        templateName: 'order_update',
        templateParams: ['A123', 'Friday'],
      }
    );
    expect(captured.message?.media_url).toBe(
      'https://cdn.example.com/banner.png'
    );
  });

  it('stores no media for a template without a media header', async () => {
    const captured: CapturedWrites = {};
    await sendMessageToConversation(sendPathDb([TEMPLATE_ROW], captured), 'acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateParams: ['A123', 'Friday'],
      mediaUrl: 'https://cdn.example.com/ignored.png',
    });
    expect(captured.message?.media_url).toBeNull();
  });
});

// ============================================================
// Business-scoped user IDs (issue #519)
//
// Meta withholds the phone number for a customer who has adopted a
// WhatsApp username, so their contact row carries only `wa_user_id`.
// The send path used to reject those outright with "Contact phone
// number not found" — the business could receive their messages but
// never answer them.
// ============================================================

const BSUID = 'US.13491208655302741918';

describe('sendMessageToConversation — BSUID recipients (#519)', () => {
  it('sends to the BSUID when the contact has no phone number', async () => {
    const captured: CapturedWrites = {};
    const { sendTextMessage } = await import('@/lib/whatsapp/meta-api');
    vi.mocked(sendTextMessage).mockClear();

    await sendMessageToConversation(
      sendPathDb([], captured, { id: 'ct-1', phone: '', wa_user_id: BSUID }),
      'acct-1',
      { conversationId: 'cv-1', messageType: 'text', contentText: 'hi' }
    );

    expect(vi.mocked(sendTextMessage)).toHaveBeenCalledWith(
      expect.objectContaining({ to: BSUID })
    );
  });

  it('still prefers the phone number when the contact has both', async () => {
    const captured: CapturedWrites = {};
    const { sendTextMessage } = await import('@/lib/whatsapp/meta-api');
    vi.mocked(sendTextMessage).mockClear();

    await sendMessageToConversation(
      sendPathDb([], captured, {
        id: 'ct-1',
        phone: '+15551234567',
        wa_user_id: BSUID,
      }),
      'acct-1',
      { conversationId: 'cv-1', messageType: 'text', contentText: 'hi' }
    );

    // Only the phone path supports the trunk-prefix variant retry, so
    // it wins whenever we have a usable number.
    expect(vi.mocked(sendTextMessage)).toHaveBeenCalledWith(
      expect.objectContaining({ to: '15551234567' })
    );
  });

  it('falls back to the BSUID when the stored phone is unusable', async () => {
    const captured: CapturedWrites = {};
    const { sendTextMessage } = await import('@/lib/whatsapp/meta-api');
    vi.mocked(sendTextMessage).mockClear();

    await sendMessageToConversation(
      sendPathDb([], captured, {
        id: 'ct-1',
        phone: 'not-a-number',
        wa_user_id: BSUID,
      }),
      'acct-1',
      { conversationId: 'cv-1', messageType: 'text', contentText: 'hi' }
    );

    expect(vi.mocked(sendTextMessage)).toHaveBeenCalledWith(
      expect.objectContaining({ to: BSUID })
    );
  });

  it('400s when the contact has neither a usable phone nor a BSUID', async () => {
    const captured: CapturedWrites = {};
    await expect(
      sendMessageToConversation(
        sendPathDb([], captured, { id: 'ct-1', phone: '' }),
        'acct-1',
        { conversationId: 'cv-1', messageType: 'text', contentText: 'hi' }
      )
    ).rejects.toThrow(/no phone number or WhatsApp user ID/);
  });

  it('ignores a wa_user_id that is not BSUID-shaped', async () => {
    const captured: CapturedWrites = {};
    await expect(
      sendMessageToConversation(
        sendPathDb([], captured, {
          id: 'ct-1',
          phone: '',
          wa_user_id: 'garbage',
        }),
        'acct-1',
        { conversationId: 'cv-1', messageType: 'text', contentText: 'hi' }
      )
    ).rejects.toThrow(/no phone number or WhatsApp user ID/);
  });
});

describe('sendMessageToConversation — statuses that beat the insert', () => {
  it('applies any status Meta delivered before the row existed', async () => {
    applyPendingMessageStatuses.mockClear();

    await sendMessageToConversation(
      sendPathDb([], {}, { id: 'ct-1', phone: '+15551234567' }),
      'acct-1',
      { conversationId: 'cv-1', messageType: 'text', contentText: 'hi' }
    );

    expect(applyPendingMessageStatuses).toHaveBeenCalledTimes(1);
    expect(applyPendingMessageStatuses).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
      'wamid.text'
    );
  });
});

// ============================================================
// Service-role boundaries (migrations 063 / 064).
//
// Authorization and ownership READS stay on the caller's client (`db`).
// The service role is used for exactly three things, and only after the
// conversation, its contact and the reply target are verified:
// the config read, a legacy-token re-encryption, and the message insert.
// ============================================================

describe('sendMessageToConversation — service-role boundaries (migrations 063/064)', () => {
  const TEXT = {
    conversationId: 'cv-1',
    messageType: 'text',
    contentText: 'hi',
  } as const satisfies SendMessageParams;

  let captured: CapturedWrites;

  const sendText = async () =>
    vi.mocked((await import('@/lib/whatsapp/meta-api')).sendTextMessage);

  beforeEach(async () => {
    captured = {};
    userCalls.length = 0;
    admin.calls = [];
    admin.invocations = 0;
    admin.config = { id: 'cfg-1', phone_number_id: 'pn-1', access_token: 'token' };
    enc.legacy = false;
    (await sendText()).mockClear();
  });

  it('reads the config through the service role: exact columns, the caller\'s account only', async () => {
    await sendMessageToConversation(sendPathDb([], captured), 'acct-1', TEXT);

    expect(admin.calls.filter((c) => c.table === 'whatsapp_config')).toEqual([
      {
        table: 'whatsapp_config',
        op: 'select',
        columns: 'id, phone_number_id, access_token',
        eq: [['account_id', 'acct-1']],
      },
    ]);
    expect(userCalls.map((c) => c.table)).not.toContain('whatsapp_config');
  });

  it('inserts the message through the service role, never through the caller\'s client', async () => {
    await sendMessageToConversation(sendPathDb([], captured), 'acct-1', {
      ...TEXT,
      senderId: 'user-7',
    });

    expect(admin.calls.filter((c) => c.op === 'insert').map((c) => c.table)).toEqual([
      'messages',
    ]);
    expect(userCalls.filter((c) => c.table === 'messages' && c.op === 'insert')).toEqual([]);
    expect(captured.message).toMatchObject({
      conversation_id: 'cv-1',
      sender_type: 'agent',
      status: 'sent',
      message_id: 'wamid.text',
      sender_id: 'user-7',
    });
  });

  it('server-sets every field that says where the row belongs or what it claims', async () => {
    // A JS caller could pass extra properties; none may reach the row.
    const forged = {
      ...TEXT,
      senderId: 'user-7',
      sender_type: 'customer',
      status: 'read',
      message_id: 'wamid.forged',
      account_id: 'acct-evil',
      conversation_id: 'cv-evil',
    } as unknown as SendMessageParams;

    await sendMessageToConversation(sendPathDb([], captured), 'acct-1', forged);

    expect(captured.message).toMatchObject({
      conversation_id: 'cv-1',
      sender_type: 'agent',
      status: 'sent',
      message_id: 'wamid.text', // what Meta returned, not what was passed
      sender_id: 'user-7',
    });
    expect(captured.message).not.toHaveProperty('account_id');
    expect(admin.calls.find((c) => c.table === 'whatsapp_config')?.eq).toEqual([
      ['account_id', 'acct-1'],
    ]);
  });

  it('reads the conversation through the caller\'s client, filtered by id AND account', async () => {
    await sendMessageToConversation(sendPathDb([], captured), 'acct-1', TEXT);

    expect(userCalls[0]).toEqual({
      table: 'conversations',
      op: 'select',
      eq: [
        ['id', 'cv-1'],
        ['account_id', 'acct-1'],
      ],
    });
  });

  it('scopes the conversation preview update by id AND account', async () => {
    await sendMessageToConversation(sendPathDb([], captured), 'acct-1', TEXT);

    const update = userCalls.find((c) => c.table === 'conversations' && c.op === 'update');
    expect(update?.eq).toEqual([
      ['id', 'cv-1'],
      ['account_id', 'acct-1'],
    ]);
  });

  it('scopes the contact phone auto-fix by id AND account', async () => {
    // First variant rejected as "not in allowed list", the next one accepted.
    (await sendText()).mockRejectedValueOnce(
      new Error('(#131030) Recipient phone number not in allowed list')
    );

    await sendMessageToConversation(sendPathDb([], captured), 'acct-1', TEXT);

    const fix = userCalls.find((c) => c.table === 'contacts' && c.op === 'update');
    expect(fix?.eq).toEqual([
      ['id', 'ct-1'],
      ['account_id', 'acct-1'],
    ]);
  });

  it('re-encrypts a legacy token through the service role, scoped by id AND account', async () => {
    enc.legacy = true;

    await sendMessageToConversation(sendPathDb([], captured), 'acct-1', TEXT);

    expect(
      admin.calls.filter((c) => c.table === 'whatsapp_config' && c.op === 'update')
    ).toEqual([
      {
        table: 'whatsapp_config',
        op: 'update',
        row: { access_token: 'token' },
        eq: [
          ['id', 'cfg-1'],
          ['account_id', 'acct-1'],
        ],
      },
    ]);
    expect(
      userCalls.filter((c) => c.table === 'whatsapp_config' && c.op === 'update')
    ).toEqual([]);
  });

  describe('the service role is never reached before ownership is established', () => {
    it('conversation not found in the caller\'s account → 404', async () => {
      const missing = {
        from: () => {
          const b: Record<string, unknown> = {};
          b.select = () => b;
          b.eq = () => b;
          b.single = async () => ({ data: null, error: { message: 'no rows' } });
          return b;
        },
      } as unknown as SupabaseClient;

      await expect(sendMessageToConversation(missing, 'acct-1', TEXT)).rejects.toMatchObject({
        code: 'not_found',
        status: 404,
      });
      expect(admin.invocations).toBe(0);
      expect(await sendText()).not.toHaveBeenCalled();
    });

    it('the conversation\'s contact belongs to another account → 404, nothing sent', async () => {
      await expect(
        sendMessageToConversation(
          sendPathDb([], captured, {
            id: 'ct-x',
            phone: '+15551234567',
            account_id: 'acct-other',
          }),
          'acct-1',
          TEXT
        )
      ).rejects.toMatchObject({ code: 'not_found', status: 404 });

      expect(admin.invocations).toBe(0);
      expect(await sendText()).not.toHaveBeenCalled();
      expect(captured.message).toBeUndefined();
    });

    it('a reply target outside this conversation → 400, nothing sent', async () => {
      await expect(
        sendMessageToConversation(sendPathDb([], captured), 'acct-1', {
          ...TEXT,
          replyToMessageId: 'msg-from-elsewhere',
        })
      ).rejects.toMatchObject({ code: 'bad_request', status: 400 });

      expect(admin.invocations).toBe(0);
      expect(await sendText()).not.toHaveBeenCalled();
    });
  });

  describe('nothing is persisted when the send does not happen', () => {
    it('no WhatsApp config → whatsapp_not_configured (400), Meta never called', async () => {
      admin.config = null;

      await expect(
        sendMessageToConversation(sendPathDb([], captured), 'acct-1', TEXT)
      ).rejects.toMatchObject({ code: 'whatsapp_not_configured', status: 400 });

      expect(await sendText()).not.toHaveBeenCalled();
      expect(admin.calls.filter((c) => c.op === 'insert')).toEqual([]);
    });

    it('Meta refuses the message → 502, and no message row is written', async () => {
      (await sendText()).mockRejectedValueOnce(new Error('(#100) Invalid parameter'));

      await expect(
        sendMessageToConversation(sendPathDb([], captured), 'acct-1', TEXT)
      ).rejects.toMatchObject({ code: 'meta_error', status: 502 });

      expect(admin.calls.filter((c) => c.op === 'insert')).toEqual([]);
      expect(captured.message).toBeUndefined();
    });
  });
});
