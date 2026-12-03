import { beforeEach, describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createBroadcast,
  finalizeBroadcastStatus,
  BroadcastError,
} from './broadcast-core';

// Contact resolution and token decryption are exercised elsewhere — stub
// them so these tests focus on the persistence boundary.
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: () => 'plain-access-token',
}));
vi.mock('@/lib/api/v1/contacts', () => ({
  findOrCreateContact: vi.fn(async () => ({ id: 'c1' })),
}));

// The service-role client. Migration 063 stops signed-in clients reading the
// stored WhatsApp token, so createBroadcast reads it with the service role,
// scoped to the account. This mock records exactly what it is asked for, and
// how many times the admin client was requested at all.
const admin = vi.hoisted(() => ({
  // What the service role serves for whatsapp_config (null = no row).
  config: null as Record<string, unknown> | null,
  invocations: 0,
  calls: [] as { table: string; columns: string; eq: [string, unknown][] }[],
  // Tables the signed-in (RLS) client passed to createBroadcast was asked about.
  userTables: [] as string[],
}));

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => {
    admin.invocations += 1;
    return {
      from(table: string) {
        const call = { table, columns: '', eq: [] as [string, unknown][] };
        admin.calls.push(call);
        const chain = {
          select: (columns: string) => {
            call.columns = columns;
            return chain;
          },
          eq: (column: string, value: unknown) => {
            call.eq.push([column, value]);
            return chain;
          },
          single: () =>
            Promise.resolve(
              admin.config
                ? { data: admin.config, error: null }
                : { data: null, error: { message: 'no rows' } }
            ),
        };
        return chain;
      },
    };
  },
}));

beforeEach(() => {
  admin.config = { phone_number_id: 'pn-1', access_token: 'enc' };
  admin.invocations = 0;
  admin.calls = [];
  admin.userTables = [];
});

// These assertions all fire in the pure validation prologue, before
// any Supabase call — a bare stub is enough.
const db = {} as SupabaseClient;

describe('createBroadcast validation', () => {
  it('rejects a missing template_name', async () => {
    await expect(
      createBroadcast(db, 'acc', 'user', {
        templateName: '',
        recipients: [{ to: '+14155550123' }],
      })
    ).rejects.toMatchObject({ code: 'bad_request', status: 400 });
  });

  it('rejects an empty recipient list', async () => {
    await expect(
      createBroadcast(db, 'acc', 'user', {
        templateName: 'promo',
        recipients: [],
      })
    ).rejects.toBeInstanceOf(BroadcastError);
  });

  it('rejects more than 1000 recipients', async () => {
    const recipients = Array.from({ length: 1001 }, () => ({
      to: '+14155550123',
    }));
    await expect(
      createBroadcast(db, 'acc', 'user', { templateName: 'promo', recipients })
    ).rejects.toMatchObject({ status: 400 });
  });
});

// Build a Supabase-shaped mock that gets createBroadcast past its config +
// template lookups and into persistence. `rpcResult` is what the atomic
// create_broadcast_with_recipients RPC returns.
function makeDb(rpcResult: { data: unknown; error: unknown }) {
  const calls = {
    rpc: [] as { name: string; args: unknown }[],
    // Incremented if the OLD non-atomic path (a direct broadcasts /
    // broadcast_recipients insert) is ever reached — it must not be.
    usedDirectInsert: 0,
  };
  const database = {
    from(table: string) {
      admin.userTables.push(table);
      if (table === 'whatsapp_config') {
        // A signed-in client gets "permission denied" for the stored token
        // (migration 063). If createBroadcast ever went back to this client,
        // every case below would fail with whatsapp_not_configured.
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: null,
                  error: { message: 'permission denied for table whatsapp_config' },
                }),
            }),
          }),
        };
      }
      if (table === 'message_templates') {
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
        };
        return chain;
      }
      if (table === 'broadcasts' || table === 'broadcast_recipients') {
        calls.usedDirectInsert++;
        return {
          insert: () => ({
            select: () => ({
              single: () =>
                Promise.resolve({ data: { id: 'orphan' }, error: null }),
            }),
          }),
        };
      }
      throw new Error(`unexpected table: ${table}`);
    },
    rpc(name: string, args: unknown) {
      calls.rpc.push({ name, args });
      return Promise.resolve(rpcResult);
    },
  } as unknown as SupabaseClient;
  return { db: database, calls };
}

describe('createBroadcast recipient validation (#586)', () => {
  it('counts a recipient without a leading + as rejected instead of sending it abroad', async () => {
    const { db } = makeDb({
      data: [{ broadcast_id: 'b-1', recipient_id: 'r-1', contact_id: 'c1' }],
      error: null,
    });

    const plan = await createBroadcast(db, 'acc', 'user', {
      templateName: 'promo',
      recipients: [
        { to: '4155551212' }, // US national → Meta would read +41 (Switzerland)
        { to: '14155550123' }, // country code but no + — indistinguishable
        { to: '+14155550123' },
      ],
    });

    expect(plan.rejected).toBe(2);
    expect(plan.planned).toEqual([
      { recipientRowId: 'r-1', phone: '14155550123', params: [] },
    ]);
  });

  it('counts recipients that resolve to an already-listed contact as duplicates', async () => {
    const { db } = makeDb({
      data: [{ broadcast_id: 'b-1', recipient_id: 'r-1', contact_id: 'c1' }],
      error: null,
    });

    const plan = await createBroadcast(db, 'acc', 'user', {
      templateName: 'promo',
      recipients: [
        { to: '+14155550123', params: ['first'] },
        { to: '+1 415 555 0123', params: ['second'] },
        { to: 'invalid' },
      ],
    });

    expect(plan.rejected).toBe(1);
    expect(plan.duplicates).toBe(1);
    expect(plan.planned).toEqual([
      { recipientRowId: 'r-1', phone: '14155550123', params: ['first'] },
    ]);
  });

  it('fails the whole request when no recipient carries a country code', async () => {
    const { db, calls } = makeDb({ data: [], error: null });
    await expect(
      createBroadcast(db, 'acc', 'user', {
        templateName: 'promo',
        recipients: [{ to: '4155551212' }],
      })
    ).rejects.toMatchObject({ code: 'bad_request', status: 400 });
    expect(calls.rpc).toHaveLength(0);
  });
});

describe('createBroadcast atomicity (#370)', () => {
  it('creates parent + recipients through the atomic RPC, never a bare parent insert', async () => {
    const { db, calls } = makeDb({
      data: [{ broadcast_id: 'b-1', recipient_id: 'r-1', contact_id: 'c1' }],
      error: null,
    });

    const plan = await createBroadcast(db, 'acc', 'user', {
      templateName: 'promo',
      recipients: [{ to: '+14155550123' }],
    });

    expect(calls.rpc).toHaveLength(1);
    expect(calls.rpc[0].name).toBe('create_broadcast_with_recipients');
    expect(calls.usedDirectInsert).toBe(0);
    expect(plan.broadcastId).toBe('b-1');
    expect(plan.planned).toEqual([
      { recipientRowId: 'r-1', phone: '14155550123', params: [] },
    ]);
  });

  it('sends one params array per contact, even for a single-variable template', async () => {
    const { db, calls } = makeDb({
      data: [{ broadcast_id: 'b-1', recipient_id: 'r-1', contact_id: 'c1' }],
      error: null,
    });

    await createBroadcast(db, 'acc', 'user', {
      templateName: 'promo',
      recipients: [{ to: '+14155550123', params: ['Ann'] }],
    });

    const args = calls.rpc[0].args as {
      p_contact_ids: string[];
      p_template_params: unknown;
    };
    expect(args.p_contact_ids).toEqual(['c1']);
    expect(args.p_template_params).toEqual([['Ann']]);
  });

  it('throws and leaves no orphaned parent when the atomic create fails', async () => {
    const { db, calls } = makeDb({
      data: null,
      error: { message: 'recipient insert failed' },
    });

    await expect(
      createBroadcast(db, 'acc', 'user', {
        templateName: 'promo',
        recipients: [{ to: '+14155550123' }],
      })
    ).rejects.toBeInstanceOf(BroadcastError);

    // The RPC was the only persistence attempt; because it runs both
    // inserts in a single transaction, its failure rolls the parent back —
    // there is no separate parent insert that could survive as an orphan.
    expect(calls.rpc).toHaveLength(1);
    expect(calls.usedDirectInsert).toBe(0);
  });
});

// ============================================================
// Stored-token read via the service role (migration 063).
//
// NOTE on columns: createBroadcast currently selects '*' from whatsapp_config
// and uses only phone_number_id + access_token. These tests deliberately pin
// the table and the account scope, not the column list, so they don't bless
// the broad select; narrowing it is a separate production change.
// ============================================================

describe('createBroadcast: stored-token read via the service role', () => {
  const request = { templateName: 'promo', recipients: [{ to: '+14155550123' }] };
  const rpcOk = {
    data: [{ broadcast_id: 'b-1', recipient_id: 'r-1', contact_id: 'c1' }],
    error: null,
  };

  it('reads whatsapp_config once, through the service role, scoped to the account', async () => {
    const { db } = makeDb(rpcOk);

    await createBroadcast(db, 'acc', 'user', request);

    expect(admin.calls).toHaveLength(1);
    expect(admin.calls[0].table).toBe('whatsapp_config');
    expect(admin.calls[0].eq).toEqual([['account_id', 'acc']]);
  });

  it('scopes the read to whichever account the caller was authorised for', async () => {
    const { db } = makeDb(rpcOk);

    await createBroadcast(db, 'acc-2', 'user', request);

    expect(admin.calls).toHaveLength(1);
    expect(admin.calls[0].eq).toEqual([['account_id', 'acc-2']]);
  });

  it('never asks the signed-in client for whatsapp_config', async () => {
    const { db } = makeDb(rpcOk);

    await createBroadcast(db, 'acc', 'user', request);

    expect(admin.userTables).not.toContain('whatsapp_config');
    expect(admin.userTables).toContain('message_templates');
  });

  it('puts the decrypted token and the phone number id into the plan', async () => {
    const { db } = makeDb(rpcOk);

    const plan = await createBroadcast(db, 'acc', 'user', request);

    expect(plan.accessToken).toBe('plain-access-token');
    expect(plan.phoneNumberId).toBe('pn-1');
  });

  it('throws whatsapp_not_configured (400) and persists nothing when the account has no config', async () => {
    admin.config = null;
    const { db, calls } = makeDb(rpcOk);

    await expect(createBroadcast(db, 'acc', 'user', request)).rejects.toMatchObject({
      code: 'whatsapp_not_configured',
      status: 400,
    });
    expect(calls.rpc).toHaveLength(0);
    expect(calls.usedDirectInsert).toBe(0);
  });

  it('never reaches the service role when the request fails validation first', async () => {
    await expect(
      createBroadcast({} as SupabaseClient, 'acc', 'user', {
        templateName: '',
        recipients: [{ to: '+14155550123' }],
      })
    ).rejects.toMatchObject({ code: 'bad_request', status: 400 });
    await expect(
      createBroadcast({} as SupabaseClient, 'acc', 'user', {
        templateName: 'promo',
        recipients: [],
      })
    ).rejects.toBeInstanceOf(BroadcastError);

    expect(admin.invocations).toBe(0);
    expect(admin.calls).toEqual([]);
  });
});

// ============================================================
// Terminal status (#472). Derived from the recipient rows, not from a
// counter local to one delivery pass — a resume only sends the
// leftovers, so "nothing sent this pass" must not condemn a campaign
// that already delivered hundreds.
// ============================================================

function statusDb(
  counts: Record<string, number>,
  total: number,
  writes: { update?: Record<string, unknown> },
) {
  return {
    from(table: string) {
      let status: string | null = null;
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (col: string, val: unknown) => {
          if (col === 'status') status = val as string;
          return b;
        },
        update: (row: Record<string, unknown>) => {
          if (table === 'broadcasts') writes.update = row;
          return b;
        },
        then: (resolve: (r: { count: number; error: null }) => unknown) =>
          resolve({
            count: status === null ? total : (counts[status] ?? 0),
            error: null,
          }),
      };
      return b;
    },
  } as unknown as SupabaseClient;
}

describe('finalizeBroadcastStatus', () => {
  it('leaves a capped pass in "sending" while recipients are still pending', async () => {
    const writes: { update?: Record<string, unknown> } = {};
    await finalizeBroadcastStatus(statusDb({ pending: 25 }, 1025, writes), 'b-1');
    // No write at all — the UI keeps offering Resume.
    expect(writes.update).toBeUndefined();
  });

  it('marks a fully-failed broadcast failed', async () => {
    const writes: { update?: Record<string, unknown> } = {};
    await finalizeBroadcastStatus(
      statusDb({ pending: 0, failed: 10 }, 10, writes),
      'b-1',
    );
    expect(writes.update?.status).toBe('failed');
  });

  it('marks a partially-failed broadcast sent', async () => {
    const writes: { update?: Record<string, unknown> } = {};
    await finalizeBroadcastStatus(
      statusDb({ pending: 0, failed: 3 }, 10, writes),
      'b-1',
    );
    // 7 people got the message; failed_count carries the other 3.
    expect(writes.update?.status).toBe('sent');
  });

  it('does not condemn a campaign whose resume pass sent nothing new', async () => {
    const writes: { update?: Record<string, unknown> } = {};
    // 800 delivered on the original pass, the 200-recipient resume all
    // failed. Pre-fix this wrote 'failed' off a pass-local counter.
    await finalizeBroadcastStatus(
      statusDb({ pending: 0, failed: 200 }, 1000, writes),
      'b-1',
    );
    expect(writes.update?.status).toBe('sent');
  });
});
