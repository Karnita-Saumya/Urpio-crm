import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { BroadcastError } from './broadcast-core';
import {
  claimBroadcastDelivery,
  planBroadcastResume,
  releaseBroadcastDelivery,
  RESUME_MAX_PER_REQUEST,
  RESUME_MAX_SCAN_PAGES,
} from './broadcast-resume';

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => `decrypted:${v}`,
}));

// The service-role client. Migration 063 stops signed-in clients reading the
// stored WhatsApp token, so planBroadcastResume reads it with the service role,
// scoped to the account. This mock records exactly what it is asked for, and
// how many times the admin client was requested at all.
const admin = vi.hoisted(() => ({
  // What the service role serves for whatsapp_config (null = no row). Set by
  // `planDb` from each fixture's `config`.
  config: null as Record<string, unknown> | null,
  invocations: 0,
  calls: [] as { table: string; columns: string; eq: [string, unknown][] }[],
  // Tables the signed-in (RLS) client passed to planBroadcastResume was asked about.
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
          single: async () =>
            admin.config
              ? { data: admin.config, error: null }
              : { data: null, error: { message: 'no rows' } },
        };
        return chain;
      },
    };
  },
}));

beforeEach(() => {
  admin.config = null;
  admin.invocations = 0;
  admin.calls = [];
  admin.userTables = [];
});

// ============================================================
// Claim / release — the mutex that stops a double-send.
// ============================================================

interface ClaimCall {
  update: Record<string, unknown>;
  filters: Record<string, unknown>;
  or?: string;
}

function claimDb(returnedRows: unknown[], calls: ClaimCall[]): SupabaseClient {
  return {
    from() {
      const call: ClaimCall = { update: {}, filters: {} };
      const b: Record<string, unknown> = {
        update: (row: Record<string, unknown>) => {
          call.update = row;
          calls.push(call);
          return b;
        },
        eq: (col: string, val: unknown) => {
          call.filters[col] = val;
          return b;
        },
        or: (expr: string) => {
          call.or = expr;
          return b;
        },
        select: async () => ({ data: returnedRows, error: null }),
        then: (resolve: (r: { error: null }) => unknown) =>
          resolve({ error: null }),
      };
      return b;
    },
  } as unknown as SupabaseClient;
}

describe('claimBroadcastDelivery', () => {
  it('claims when the conditional UPDATE matched a row', async () => {
    const calls: ClaimCall[] = [];
    const ok = await claimBroadcastDelivery(
      claimDb([{ id: 'bc-1' }], calls),
      'acct-1',
      'bc-1',
      new Date('2026-08-11T12:00:00Z'),
    );

    expect(ok).toBe(true);
    expect(calls[0].filters).toEqual({ id: 'bc-1', account_id: 'acct-1' });
    expect(calls[0].update.delivery_locked_at).toBe(
      '2026-08-11T12:00:00.000Z',
    );
  });

  it('refuses when another pass already holds the lock', async () => {
    // The UPDATE's WHERE didn't match — someone else got there first.
    const ok = await claimBroadcastDelivery(
      claimDb([], []),
      'acct-1',
      'bc-1',
    );
    expect(ok).toBe(false);
  });

  it('treats a lock older than the staleness window as abandoned', async () => {
    const calls: ClaimCall[] = [];
    await claimBroadcastDelivery(
      claimDb([{ id: 'bc-1' }], calls),
      'acct-1',
      'bc-1',
      new Date('2026-08-11T12:00:00Z'),
    );
    // 30 minutes before "now" — a pass whose process died is recoverable
    // without touching the database by hand.
    expect(calls[0].or).toBe(
      'and(or(delivery_locked_at.is.null,delivery_locked_at.lt.2026-08-11T11:30:00.000Z),or(delivery_lease_until.is.null,delivery_lease_until.lt.2026-08-11T12:00:00.000Z))',
    );
  });

  it('waits out a live wizard send and revokes its lease when taking over', async () => {
    const calls: ClaimCall[] = [];
    await claimBroadcastDelivery(
      claimDb([{ id: 'bc-1' }], calls),
      'acct-1',
      'bc-1',
      new Date('2026-08-11T12:00:00Z'),
    );
    expect(calls[0].or).toContain('delivery_lease_until.lt.2026-08-11T12:00:00.000Z');
    expect(calls[0].update.delivery_lease_until).toBeNull();
  });

  it('is scoped to the account, so another tenant cannot claim it', async () => {
    const calls: ClaimCall[] = [];
    await claimBroadcastDelivery(claimDb([], calls), 'acct-9', 'bc-1');
    expect(calls[0].filters.account_id).toBe('acct-9');
  });
});

describe('releaseBroadcastDelivery', () => {
  it('clears the lock', async () => {
    const calls: ClaimCall[] = [];
    await releaseBroadcastDelivery(claimDb([], calls), 'bc-1');
    expect(calls[0].update).toEqual({ delivery_locked_at: null });
    expect(calls[0].filters).toEqual({ id: 'bc-1' });
  });
});

// ============================================================
// Planning — which recipients a pass picks up, and with what params.
// ============================================================

interface PlanFixture {
  broadcast?: Record<string, unknown> | null;
  recipients?: Record<string, unknown>[];
  recipientCount?: number;
  config?: Record<string, unknown> | null;
  templates?: Record<string, unknown>[];
}

interface PlanWrites {
  statusFilter?: unknown;
  failedIds?: unknown;
  failedIdBatches?: unknown[];
  failedUpdate?: Record<string, unknown>;
  ranges?: [number, number][];
}

function planDb(fx: PlanFixture, writes: PlanWrites = {}): SupabaseClient {
  // The stored token is read with the service role, not through this
  // signed-in client (migration 063) — so the fixture's `config` is what the
  // admin mock serves. Every existing fixture keeps working unchanged.
  admin.config = fx.config === undefined ? null : fx.config;
  return {
    from(table: string) {
      admin.userTables.push(table);
      let range: [number, number] | null = null;
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => b,
        order: () => b,
        range: (from: number, to: number) => {
          range = [from, to];
          writes.ranges = [...(writes.ranges ?? []), range];
          return b;
        },
        in: (col: string, vals: unknown) => {
          if (col === 'status') writes.statusFilter = vals;
          if (col === 'id') {
            writes.failedIds = vals;
            writes.failedIdBatches = [...(writes.failedIdBatches ?? []), vals];
          }
          return b;
        },
        update: (row: Record<string, unknown>) => {
          writes.failedUpdate = row;
          return b;
        },
        maybeSingle: async () => ({
          data: fx.broadcast === undefined ? null : fx.broadcast,
          error: null,
        }),
        // Only the stored-token lookup uses .single(). A signed-in client gets
        // "permission denied" for it (migration 063); if planBroadcastResume
        // ever went back to this client, every planning case would fail with
        // whatsapp_not_configured.
        single: async () => ({
          data: null,
          error: { message: 'permission denied for table whatsapp_config' },
        }),
        then: (
          resolve: (r: { data: unknown[]; count?: number; error: null }) => unknown,
        ) => {
          if (table === 'broadcast_recipients') {
            const all = fx.recipients ?? [];
            return resolve({
              data: range ? all.slice(range[0], range[1] + 1) : all,
              count: fx.recipientCount ?? all.length,
              error: null,
            });
          }
          if (table === 'message_templates') {
            return resolve({ data: fx.templates ?? [], error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return b;
    },
  } as unknown as SupabaseClient;
}

const BROADCAST = {
  id: 'bc-1',
  template_name: 'order_update',
  template_language: 'en_US',
};

const CONFIG = { phone_number_id: 'pn-1', access_token: 'tok' };

function recipient(
  id: string,
  phone: string | null,
  params: unknown = ['A123'],
) {
  return {
    id,
    template_params: params,
    contact: phone ? { phone } : null,
  };
}

describe('planBroadcastResume', () => {
  it('plans the outstanding recipients with their frozen params', async () => {
    const writes: PlanWrites = {};
    const { plan, remaining, unsendable } = await planBroadcastResume(
      planDb(
        {
          broadcast: BROADCAST,
          config: CONFIG,
          recipients: [
            recipient('r1', '+15551234567', ['A123', 'Friday']),
            recipient('r2', '+15559876543', ['B456', 'Monday']),
          ],
        },
        writes,
      ),
      'acct-1',
      'bc-1',
      'pending',
    );

    expect(writes.statusFilter).toEqual(['pending']);
    // Phones are stored sanitized (no leading '+'), same as the shape
    // createBroadcast plans — deliverBroadcast feeds them to
    // phoneVariants from here.
    expect(plan.planned).toEqual([
      {
        recipientRowId: 'r1',
        phone: '15551234567',
        params: ['A123', 'Friday'],
      },
      {
        recipientRowId: 'r2',
        phone: '15559876543',
        params: ['B456', 'Monday'],
      },
    ]);
    expect(plan.accessToken).toBe('decrypted:tok');
    expect(remaining).toBe(0);
    expect(unsendable).toBe(0);
  });

  it('scopes to failed rows when retrying, and to both for "all"', async () => {
    const failedWrites: PlanWrites = {};
    await planBroadcastResume(
      planDb(
        {
          broadcast: BROADCAST,
          config: CONFIG,
          recipients: [recipient('r1', '+15551234567')],
        },
        failedWrites,
      ),
      'acct-1',
      'bc-1',
      'failed',
    );
    expect(failedWrites.statusFilter).toEqual(['failed']);

    const allWrites: PlanWrites = {};
    await planBroadcastResume(
      planDb(
        {
          broadcast: BROADCAST,
          config: CONFIG,
          recipients: [recipient('r1', '+15551234567')],
        },
        allWrites,
      ),
      'acct-1',
      'bc-1',
      'all',
    );
    expect(allWrites.statusFilter).toEqual(['pending', 'failed']);
  });

  it('treats a missing or malformed params column as no params', async () => {
    const { plan } = await planBroadcastResume(
      planDb({
        broadcast: BROADCAST,
        config: CONFIG,
        recipients: [
          // Rows created before migration 038 carry NULL.
          recipient('r1', '+15551234567', null),
          recipient('r2', '+15559876543', 'not-an-array'),
        ],
      }),
      'acct-1',
      'bc-1',
      'pending',
    );
    expect(plan.planned.map((p) => p.params)).toEqual([[], []]);
  });

  it('fails unsendable rows up front so they stop blocking the status', async () => {
    const writes: PlanWrites = {};
    const { plan, unsendable } = await planBroadcastResume(
      planDb(
        {
          broadcast: BROADCAST,
          config: CONFIG,
          recipients: [
            recipient('r1', '+15551234567'),
            recipient('r2', null),
            recipient('r3', 'nonsense'),
          ],
        },
        writes,
      ),
      'acct-1',
      'bc-1',
      'pending',
    );

    // Left 'pending', these would keep the broadcast in 'sending'
    // forever — the exact symptom being fixed.
    expect(unsendable).toBe(2);
    expect(writes.failedIds).toEqual(['r2', 'r3']);
    expect(writes.failedUpdate?.status).toBe('failed');
    expect(plan.planned).toHaveLength(1);
  });

  it('caps one pass and reports the leftover', async () => {
    const many = Array.from({ length: RESUME_MAX_PER_REQUEST + 25 }, (_, i) =>
      recipient(`r${i}`, '+1555000' + String(i).padStart(4, '0')),
    );
    const { plan, remaining } = await planBroadcastResume(
      planDb({ broadcast: BROADCAST, config: CONFIG, recipients: many }),
      'acct-1',
      'bc-1',
      'pending',
    );
    expect(plan.planned).toHaveLength(RESUME_MAX_PER_REQUEST);
    // Surfaced to the caller rather than silently dropped.
    expect(remaining).toBe(25);
  });

  it('counts the backlog the 1000-row page did not load', async () => {
    const firstPage = Array.from({ length: RESUME_MAX_PER_REQUEST }, (_, i) =>
      recipient(`r${i}`, '+1555000' + String(i).padStart(4, '0')),
    );
    const { plan, remaining } = await planBroadcastResume(
      planDb({
        broadcast: BROADCAST,
        config: CONFIG,
        recipients: firstPage,
        recipientCount: 2812,
      }),
      'acct-1',
      'bc-1',
      'pending',
    );
    expect(plan.planned).toHaveLength(RESUME_MAX_PER_REQUEST);
    expect(remaining).toBe(2812 - RESUME_MAX_PER_REQUEST);
  });

  it('reads past a first page filled with unsendable rows', async () => {
    const writes: PlanWrites = {};
    const rows = [
      ...Array.from({ length: RESUME_MAX_PER_REQUEST }, (_, i) =>
        recipient(`bad${i}`, null),
      ),
      recipient('ok1', '+15551234567'),
      recipient('ok2', '+15559876543'),
    ];
    const { plan, remaining, unsendable } = await planBroadcastResume(
      planDb({ broadcast: BROADCAST, config: CONFIG, recipients: rows }, writes),
      'acct-1',
      'bc-1',
      'failed',
    );
    expect(plan.planned.map((p) => p.recipientRowId)).toEqual(['ok1', 'ok2']);
    expect(remaining).toBe(0);
    expect(unsendable).toBe(RESUME_MAX_PER_REQUEST);
    expect(writes.ranges).toEqual([
      [0, RESUME_MAX_PER_REQUEST - 1],
      [RESUME_MAX_PER_REQUEST, 2 * RESUME_MAX_PER_REQUEST - 1],
    ]);
  });

  it('fills the cap from later pages and counts what it left unread', async () => {
    const rows = [
      ...Array.from({ length: 600 }, (_, i) => recipient(`bad${i}`, null)),
      ...Array.from({ length: RESUME_MAX_PER_REQUEST + 400 }, (_, i) =>
        recipient(`ok${i}`, '+1555000' + String(i).padStart(4, '0')),
      ),
    ];
    const { plan, remaining, unsendable } = await planBroadcastResume(
      planDb({ broadcast: BROADCAST, config: CONFIG, recipients: rows }),
      'acct-1',
      'bc-1',
      'pending',
    );
    expect(plan.planned).toHaveLength(RESUME_MAX_PER_REQUEST);
    expect(plan.planned[0].recipientRowId).toBe('ok0');
    expect(unsendable).toBe(600);
    expect(remaining).toBe(400);
  });

  it('returns an empty plan with the remainder when the scan budget runs out', async () => {
    const scanLimit = RESUME_MAX_SCAN_PAGES * RESUME_MAX_PER_REQUEST;
    const rows = [
      ...Array.from({ length: scanLimit }, (_, i) => recipient(`bad${i}`, null)),
      recipient('ok', '+15551234567'),
    ];
    const { plan, remaining, unsendable } = await planBroadcastResume(
      planDb({ broadcast: BROADCAST, config: CONFIG, recipients: rows }),
      'acct-1',
      'bc-1',
      'all',
    );
    expect(plan.planned).toEqual([]);
    expect(unsendable).toBe(scanLimit);
    expect(remaining).toBe(1);
  });

  it('refuses when every outstanding row is unsendable', async () => {
    const writes: PlanWrites = {};
    await expect(
      planBroadcastResume(
        planDb(
          {
            broadcast: BROADCAST,
            config: CONFIG,
            recipients: [recipient('bad1', null), recipient('bad2', 'nonsense')],
          },
          writes,
        ),
        'acct-1',
        'bc-1',
        'failed',
      ),
    ).rejects.toMatchObject({ code: 'nothing_to_resume' });
    expect(writes.failedIds).toEqual(['bad1', 'bad2']);
  });

  it('stamps many unsendable rows in URL-sized batches', async () => {
    const writes: PlanWrites = {};
    const rows = [
      recipient('ok', '+15551234567'),
      ...Array.from({ length: 250 }, (_, i) => recipient(`bad${i}`, null)),
    ];
    const { unsendable } = await planBroadcastResume(
      planDb({ broadcast: BROADCAST, config: CONFIG, recipients: rows }, writes),
      'acct-1',
      'bc-1',
      'pending',
    );
    expect(unsendable).toBe(250);
    const batches = (writes.failedIdBatches ?? []) as string[][];
    expect(batches.map((b) => b.length)).toEqual([100, 100, 50]);
    expect(batches.flat()).toHaveLength(250);
  });

  it('404s a broadcast that is not on this account', async () => {
    await expect(
      planBroadcastResume(
        planDb({ broadcast: null }),
        'acct-1',
        'bc-1',
        'pending',
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('refuses when there is nothing outstanding', async () => {
    await expect(
      planBroadcastResume(
        planDb({ broadcast: BROADCAST, config: CONFIG, recipients: [] }),
        'acct-1',
        'bc-1',
        'failed',
      ),
    ).rejects.toBeInstanceOf(BroadcastError);
  });

  it('resolves the template row for header + button components', async () => {
    const { plan } = await planBroadcastResume(
      planDb({
        broadcast: { ...BROADCAST, template_language: 'en_US' },
        config: CONFIG,
        recipients: [recipient('r1', '+15551234567')],
        templates: [
          {
            id: 'tpl-1',
            user_id: 'u-1',
            name: 'order_update',
            // Synced from Meta as bare 'en' — the resolver bridges it.
            language: 'en',
            body_text: 'Your order {{1}} ships on {{2}}',
          },
        ],
      }),
      'acct-1',
      'bc-1',
      'pending',
    );
    expect(plan.templateRow?.language).toBe('en');
  });
});

// ============================================================
// Stored-token read via the service role (migration 063).
//
// NOTE on columns: planBroadcastResume currently selects '*' from
// whatsapp_config and uses only phone_number_id + access_token. These tests
// deliberately pin the table and the account scope, not the column list, so
// they don't bless the broad select; narrowing it is a separate production
// change.
// ============================================================

describe('planBroadcastResume: stored-token read via the service role', () => {
  const fixture = (overrides: Partial<PlanFixture> = {}): PlanFixture => ({
    broadcast: BROADCAST,
    config: CONFIG,
    recipients: [recipient('r1', '+15551234567')],
    ...overrides,
  });

  it('reads whatsapp_config once, through the service role, scoped to the account', async () => {
    await planBroadcastResume(planDb(fixture()), 'acct-1', 'bc-1', 'pending');

    expect(admin.calls).toHaveLength(1);
    expect(admin.calls[0].table).toBe('whatsapp_config');
    expect(admin.calls[0].eq).toEqual([['account_id', 'acct-1']]);
  });

  it('scopes the read to whichever account the caller was authorised for', async () => {
    await planBroadcastResume(planDb(fixture()), 'acct-9', 'bc-1', 'pending');

    expect(admin.calls).toHaveLength(1);
    expect(admin.calls[0].eq).toEqual([['account_id', 'acct-9']]);
  });

  it('never asks the signed-in client for whatsapp_config', async () => {
    await planBroadcastResume(planDb(fixture()), 'acct-1', 'bc-1', 'pending');

    expect(admin.userTables).not.toContain('whatsapp_config');
    expect(admin.userTables).toContain('broadcast_recipients');
  });

  it('puts the decrypted token and the phone number id into the plan', async () => {
    const { plan } = await planBroadcastResume(planDb(fixture()), 'acct-1', 'bc-1', 'pending');

    expect(plan.accessToken).toBe('decrypted:tok');
    expect(plan.phoneNumberId).toBe('pn-1');
  });

  it('throws whatsapp_not_configured (400) when the account has no config', async () => {
    await expect(
      planBroadcastResume(planDb(fixture({ config: null })), 'acct-1', 'bc-1', 'pending'),
    ).rejects.toMatchObject({ code: 'whatsapp_not_configured', status: 400 });
  });

  it('never reaches the service role for a broadcast that is not on this account', async () => {
    await expect(
      planBroadcastResume(planDb({ broadcast: null, config: CONFIG }), 'acct-1', 'bc-1', 'pending'),
    ).rejects.toMatchObject({ status: 404 });

    expect(admin.invocations).toBe(0);
  });

  it('never reaches the service role when there is nothing outstanding to send', async () => {
    await expect(
      planBroadcastResume(planDb(fixture({ recipients: [] })), 'acct-1', 'bc-1', 'failed'),
    ).rejects.toBeInstanceOf(BroadcastError);

    expect(admin.invocations).toBe(0);
  });
});
