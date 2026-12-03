import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  // The account's ai_configs row as the SERVICE ROLE sees it (secrets included).
  stored: null as Record<string, unknown> | null,
  // The non-secret part of the row, as the caller's RLS client sees it (GET).
  userRow: null as Record<string, unknown> | null,
  validateCalls: [] as { provider: string; apiKey: string; baseUrl: string | null }[],
  updates: [] as Record<string, unknown>[],
  inserts: [] as Record<string, unknown>[],
  deletes: 0,
  // Caller identity / authorization.
  role: 'admin',
  accountId: 'acc-1',
  authFailure: false,
  handoffMember: true,
  // Every query the caller's RLS client received.
  userCalls: [] as { table: string; op: string; columns?: string; eq: [string, unknown][] }[],
  // Every query the service-role client received, and how often it was requested.
  adminCalls: [] as { table: string; op: string; columns?: string; eq: [string, unknown][] }[],
  adminInvocations: 0,
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))

/** The caller's RLS client. Since migration 063 it cannot read the key columns. */
function userClient() {
  return {
    from: (table: string) => {
      const call: (typeof h.userCalls)[number] = { table, op: 'select', eq: [] }
      h.userCalls.push(call)
      const b: Record<string, unknown> = {}
      b.select = (columns?: string) => {
        if (call.op === 'select') call.columns = columns
        return b
      }
      b.eq = (column: string, value: unknown) => {
        call.eq.push([column, value])
        return b
      }
      b.update = (patch: Record<string, unknown>) => {
        call.op = 'update'
        h.updates.push(patch)
        return b
      }
      b.insert = (row: Record<string, unknown>) => {
        call.op = 'insert'
        h.inserts.push(row)
        return b
      }
      b.delete = () => {
        call.op = 'delete'
        h.deletes += 1
        return b
      }
      b.maybeSingle = async () => {
        if (table === 'profiles') {
          return { data: h.handoffMember ? { user_id: 'member-1' } : null, error: null }
        }
        if (table === 'ai_configs') {
          if (/api_key|embeddings_api_key/.test(call.columns ?? '')) {
            return { data: null, error: { message: 'permission denied for table ai_configs' } }
          }
          return { data: h.userRow, error: null }
        }
        return { data: null, error: null }
      }
      // Bare await: update / insert / delete.
      b.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null })
      return b
    },
  }
}

const RANK: Record<string, number> = { viewer: 1, agent: 2, admin: 3, owner: 4 }

function failure(status: number, message: string) {
  return Object.assign(new Error(message), { status })
}

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => {
    if (h.authFailure) throw failure(401, 'Unauthorized')
    return { accountId: h.accountId, userId: 'user-1', role: h.role, supabase: userClient() }
  },
  requireRole: async (min: string) => {
    if (h.authFailure) throw failure(401, 'Unauthorized')
    if (RANK[h.role] < RANK[min]) throw failure(403, 'Forbidden')
    return { accountId: h.accountId, userId: 'user-1', role: h.role, supabase: userClient() }
  },
  toErrorResponse: (err: unknown) => ({
    body: { error: err instanceof Error ? err.message : 'error' },
    status: (err as { status?: number })?.status ?? 403,
  }),
}))

// The service-role client: records everything it is asked, serves `h.stored`.
vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => {
    h.adminInvocations += 1
    return {
      from: (table: string) => {
        const call: (typeof h.adminCalls)[number] = { table, op: 'select', eq: [] }
        h.adminCalls.push(call)
        const b: Record<string, unknown> = {}
        b.select = (columns?: string) => {
          if (call.op === 'select') call.columns = columns
          return b
        }
        b.eq = (column: string, value: unknown) => {
          call.eq.push([column, value])
          return b
        }
        for (const op of ['update', 'insert', 'delete', 'upsert']) {
          b[op] = () => {
            call.op = op
            return b
          }
        }
        b.maybeSingle = async () => ({ data: h.stored, error: null })
        b.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null })
        return b
      },
    }
  },
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (value: string) => `plain:${value}`,
  encrypt: (value: string) => `enc:${value}`,
}))

vi.mock('@/lib/ai/validate', () => ({
  validateAiCredentials: async (cfg: { provider: string; apiKey: string; baseUrl: string | null }) => {
    h.validateCalls.push({ provider: cfg.provider, apiKey: cfg.apiKey, baseUrl: cfg.baseUrl })
  },
}))

vi.mock('@/lib/ai/embeddings', () => ({
  embedTexts: async () => [],
}))

import { DELETE, GET, POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

type Res = { status: number; body: Record<string, unknown> }

function post(body: Record<string, unknown>) {
  return POST(
    new Request('http://t/api/ai/config', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  ) as unknown as Promise<Res>
}

const get = () => GET() as unknown as Promise<Res>
const del = () => DELETE() as unknown as Promise<Res>

beforeEach(() => {
  __resetRateLimitForTests()
  h.validateCalls = []
  h.updates = []
  h.inserts = []
  h.deletes = 0
  h.role = 'admin'
  h.accountId = 'acc-1'
  h.authFailure = false
  h.handoffMember = true
  h.userCalls = []
  h.adminCalls = []
  h.adminInvocations = 0
  h.userRow = null
  h.stored = {
    id: 'cfg-1',
    provider: 'openai_compatible',
    model: 'm',
    base_url: 'https://8.8.8.8/v1',
    api_key: 'enc-key',
  }
})

describe('POST /api/ai/config stored key reuse', () => {
  it('keeps the stored key when only non-credential fields change', async () => {
    const res = await post({
      provider: 'openai_compatible',
      model: 'm',
      base_url: 'https://8.8.8.8/v1',
      system_prompt: 'Be brief',
    })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toHaveLength(0)
    expect(h.updates).toHaveLength(1)
    expect(h.updates[0]).not.toHaveProperty('api_key')
  })

  it('reuses the stored key when the model changes on the same endpoint', async () => {
    const res = await post({ provider: 'openai_compatible', model: 'm2', base_url: 'https://8.8.8.8/v1/' })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toEqual([
      { provider: 'openai_compatible', apiKey: 'plain:enc-key', baseUrl: 'https://8.8.8.8/v1/' },
    ])
  })

  it('refuses to move the stored key to a new base URL', async () => {
    const res = await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://1.1.1.1/v1' })
    expect(res.status).toBe(400)
    expect(h.validateCalls).toHaveLength(0)
    expect(h.updates).toHaveLength(0)
  })

  it('refuses to move the stored key to a new provider', async () => {
    const res = await post({ provider: 'anthropic', model: 'claude' })
    expect(res.status).toBe(400)
    expect(h.validateCalls).toHaveLength(0)
    expect(h.updates).toHaveLength(0)
  })

  it('saves a new base URL together with a freshly entered key', async () => {
    const res = await post({
      provider: 'openai_compatible',
      model: 'm',
      base_url: 'https://1.1.1.1/v1',
      api_key: 'new-key',
    })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toEqual([
      { provider: 'openai_compatible', apiKey: 'new-key', baseUrl: 'https://1.1.1.1/v1' },
    ])
    expect(h.updates[0]).toMatchObject({ base_url: 'https://1.1.1.1/v1', api_key: 'enc:new-key' })
  })
})

// ---------------------------------------------------------------------------
// Secret-column access (migration 063): the encrypted keys are read with the
// service role, scoped to the caller's account, after the role check; every
// write and every non-secret read stays on the caller's RLS client.
// ---------------------------------------------------------------------------

const SECRET = /api_key|embeddings_api_key/

describe('GET /api/ai/config — secrets', () => {
  beforeEach(() => {
    h.role = 'viewer' // any member may read the config
    h.userRow = {
      provider: 'openai',
      model: 'gpt-4o-mini',
      base_url: null,
      system_prompt: 'Be brief',
      is_active: true,
      auto_reply_enabled: false,
      auto_reply_max_per_conversation: 3,
      handoff_agent_id: null,
    }
    h.stored = { api_key: 'enc-key', embeddings_api_key: 'enc-emb' }
  })

  it('returns the non-secret fields and the has_* flags — never a key', async () => {
    const res = await get()

    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      configured: true,
      has_key: true,
      has_embeddings_key: true,
      ...h.userRow,
    })
    const text = JSON.stringify(res.body)
    expect(text).not.toContain('enc-key')
    expect(text).not.toContain('enc-emb')
    expect(text).not.toContain('plain:')
    expect(res.body).not.toHaveProperty('api_key')
    expect(res.body).not.toHaveProperty('embeddings_api_key')
  })

  it('reads the non-secret fields through the caller\'s client without any key column', async () => {
    await get()

    const read = h.userCalls.find((c) => c.table === 'ai_configs')
    expect(read?.columns).toBeDefined()
    expect(read?.columns).not.toMatch(SECRET)
    expect(read?.eq).toEqual([['account_id', 'acc-1']])
  })

  it('reads ONLY the two key columns with the service role, for the caller\'s account', async () => {
    await get()

    expect(h.adminCalls).toEqual([
      {
        table: 'ai_configs',
        op: 'select',
        columns: 'api_key, embeddings_api_key',
        eq: [['account_id', 'acc-1']],
      },
    ])
  })

  it('scopes the service-role read to the account of the verified caller', async () => {
    h.accountId = 'acc-2'

    await get()

    expect(h.adminCalls[0].eq).toEqual([['account_id', 'acc-2']])
  })

  it('reports false flags when no keys are stored', async () => {
    h.stored = { api_key: null, embeddings_api_key: null }

    const res = await get()

    expect(res.body).toMatchObject({ configured: true, has_key: false, has_embeddings_key: false })
  })

  it('answers {configured:false} without touching the service role when there is no config', async () => {
    h.userRow = null

    const res = await get()

    expect(res.body).toEqual({ configured: false })
    expect(h.adminInvocations).toBe(0)
  })

  it('answers 401 for an unauthenticated caller without touching the service role', async () => {
    h.authFailure = true

    const res = await get()

    expect(res.status).toBe(401)
    expect(h.adminInvocations).toBe(0)
    expect(h.userCalls).toEqual([])
  })
})

describe('POST /api/ai/config — secrets', () => {
  it('reads the stored key with the service role: exact columns, the caller\'s account', async () => {
    await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://8.8.8.8/v1' })

    expect(h.adminCalls).toEqual([
      {
        table: 'ai_configs',
        op: 'select',
        columns: 'id, provider, model, base_url, api_key',
        eq: [['account_id', 'acc-1']],
      },
    ])
    expect(h.userCalls.filter((c) => SECRET.test(c.columns ?? ''))).toEqual([])
  })

  it('writes through the caller\'s RLS client, never through the service role', async () => {
    await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://8.8.8.8/v1' })

    expect(h.updates).toHaveLength(1)
    expect(h.userCalls.some((c) => c.table === 'ai_configs' && c.op === 'update')).toBe(true)
    expect(h.adminCalls.filter((c) => c.op !== 'select')).toEqual([])
  })

  it('inserts a new config (key encrypted) through the caller\'s RLS client', async () => {
    h.stored = null

    const res = await post({ provider: 'openai', model: 'gpt-4o-mini', api_key: 'sk-new' })

    expect(res.status).toBe(200)
    expect(h.inserts).toEqual([
      expect.objectContaining({
        account_id: 'acc-1',
        created_by: 'user-1',
        api_key: 'enc:sk-new',
      }),
    ])
    expect(h.adminCalls.filter((c) => c.op !== 'select')).toEqual([])
  })

  it('never returns a key in its response', async () => {
    const res = await post({ provider: 'openai_compatible', model: 'm2', base_url: 'https://8.8.8.8/v1' })

    expect(res.body).toEqual({ success: true })
  })

  it.each(['viewer', 'agent'])(
    'refuses a %s with 403: no key read, no validation, no write',
    async (role) => {
      h.role = role

      const res = await post({ provider: 'openai', model: 'gpt-4o-mini', api_key: 'sk-new' })

      expect(res.status).toBe(403)
      expect(h.adminInvocations).toBe(0)
      expect(h.validateCalls).toHaveLength(0)
      expect(h.updates).toHaveLength(0)
      expect(h.inserts).toHaveLength(0)
    },
  )

  it('answers 401 for an unauthenticated caller: no key read, no write', async () => {
    h.authFailure = true

    const res = await post({ provider: 'openai', model: 'gpt-4o-mini', api_key: 'sk-new' })

    expect(res.status).toBe(401)
    expect(h.adminInvocations).toBe(0)
    expect(h.updates).toHaveLength(0)
    expect(h.inserts).toHaveLength(0)
  })
})

describe('DELETE /api/ai/config — secrets', () => {
  it('deletes through the caller\'s RLS client, never the service role', async () => {
    const res = await del()

    expect(res.status).toBe(200)
    expect(h.deletes).toBe(1)
    expect(h.userCalls).toEqual([
      { table: 'ai_configs', op: 'delete', eq: [['account_id', 'acc-1']] },
    ])
    expect(h.adminInvocations).toBe(0)
  })

  it.each(['viewer', 'agent'])('refuses a %s with 403 and deletes nothing', async (role) => {
    h.role = role

    const res = await del()

    expect(res.status).toBe(403)
    expect(h.deletes).toBe(0)
    expect(h.adminInvocations).toBe(0)
  })
})
