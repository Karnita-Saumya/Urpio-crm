import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  // The account's stored key, as the SERVICE ROLE sees it.
  stored: null as { api_key: string; provider: string; base_url: string | null } | null,
  validateCalls: [] as { provider: string; apiKey: string; baseUrl: string | null }[],
  // Caller identity / authorization.
  role: 'admin',
  accountId: 'acc-1',
  authFailure: false,
  // Tables the caller's RLS client was asked about (the route needs none).
  userTables: [] as string[],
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

const RANK: Record<string, number> = { viewer: 1, agent: 2, admin: 3, owner: 4 }

function failure(status: number, message: string) {
  return Object.assign(new Error(message), { status })
}

vi.mock('@/lib/auth/account', () => ({
  requireRole: async (min: string) => {
    if (h.authFailure) throw failure(401, 'Unauthorized')
    if (RANK[h.role] < RANK[min]) throw failure(403, 'Forbidden')
    return {
      accountId: h.accountId,
      userId: 'user-1',
      role: h.role,
      // Since migration 063 this client cannot read the key columns.
      supabase: {
        from: (table: string) => {
          h.userTables.push(table)
          const b: Record<string, unknown> = {}
          b.select = () => b
          b.eq = () => b
          b.maybeSingle = async () => ({
            data: null,
            error: { message: 'permission denied for table ai_configs' },
          })
          return b
        },
      },
    }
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
          call.columns = columns
          return b
        }
        b.eq = (column: string, value: unknown) => {
          call.eq.push([column, value])
          return b
        }
        b.maybeSingle = async () => ({ data: h.stored, error: null })
        return b
      },
    }
  },
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (value: string) => `plain:${value}`,
}))

vi.mock('@/lib/ai/validate', () => ({
  validateAiCredentials: async (cfg: { provider: string; apiKey: string; baseUrl: string | null }) => {
    h.validateCalls.push({ provider: cfg.provider, apiKey: cfg.apiKey, baseUrl: cfg.baseUrl })
  },
}))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function post(body: Record<string, unknown>) {
  return POST(
    new Request('http://t/api/ai/test', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  __resetRateLimitForTests()
  h.validateCalls = []
  h.role = 'admin'
  h.accountId = 'acc-1'
  h.authFailure = false
  h.userTables = []
  h.adminCalls = []
  h.adminInvocations = 0
  h.stored = {
    api_key: 'enc-key',
    provider: 'openai_compatible',
    base_url: 'https://8.8.8.8/v1',
  }
})

describe('POST /api/ai/test stored key reuse', () => {
  it('reuses the stored key against the stored endpoint', async () => {
    const res = await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://8.8.8.8/v1/' })
    expect(res.status).toBe(200)
    expect(h.validateCalls).toEqual([
      { provider: 'openai_compatible', apiKey: 'plain:enc-key', baseUrl: 'https://8.8.8.8/v1/' },
    ])
  })

  it('never sends the stored key to a different base URL', async () => {
    const res = await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://1.1.1.1/v1' })
    expect(res.status).toBe(400)
    expect(h.validateCalls).toHaveLength(0)
  })

  it('never sends the stored key to a different provider', async () => {
    const res = await post({ provider: 'openai', model: 'gpt-4o-mini' })
    expect(res.status).toBe(400)
    expect(h.validateCalls).toHaveLength(0)
  })

  it('accepts a freshly entered key for a new base URL', async () => {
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
  })
})

// ---------------------------------------------------------------------------
// Secret-column access (migration 063).
// ---------------------------------------------------------------------------

describe('POST /api/ai/test — secrets', () => {
  it('reads the stored key with the service role: exact columns, the caller\'s account', async () => {
    await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://8.8.8.8/v1' })

    expect(h.adminCalls).toEqual([
      {
        table: 'ai_configs',
        op: 'select',
        columns: 'api_key, provider, base_url',
        eq: [['account_id', 'acc-1']],
      },
    ])
    expect(h.userTables).toEqual([])
  })

  it('scopes the read to the account of the verified caller', async () => {
    h.accountId = 'acc-2'

    await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://8.8.8.8/v1' })

    expect(h.adminCalls[0].eq).toEqual([['account_id', 'acc-2']])
  })

  it('does not read the stored key at all when a fresh key is supplied for a hosted provider', async () => {
    const res = await post({ provider: 'openai', model: 'gpt-4o-mini', api_key: 'sk-fresh' })

    expect(res.status).toBe(200)
    expect(h.adminInvocations).toBe(0)
    expect(h.validateCalls).toEqual([{ provider: 'openai', apiKey: 'sk-fresh', baseUrl: null }])
  })

  it('never returns the stored key — encrypted or decrypted', async () => {
    const res = await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://8.8.8.8/v1' })

    const text = JSON.stringify(res.body)
    expect(text).not.toContain('enc-key')
    expect(text).not.toContain('plain:')
  })

  it.each(['viewer', 'agent'])(
    'refuses a %s with 403: the stored key is never read or used',
    async (role) => {
      h.role = role

      const res = await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://8.8.8.8/v1' })

      expect(res.status).toBe(403)
      expect(h.adminInvocations).toBe(0)
      expect(h.validateCalls).toHaveLength(0)
    },
  )

  it('answers 401 for an unauthenticated caller: the stored key is never read', async () => {
    h.authFailure = true

    const res = await post({ provider: 'openai_compatible', model: 'm', base_url: 'https://8.8.8.8/v1' })

    expect(res.status).toBe(401)
    expect(h.adminInvocations).toBe(0)
    expect(h.validateCalls).toHaveLength(0)
  })
})
