import { beforeEach, describe, expect, it, vi } from 'vitest'

// POST /api/ai/knowledge — the stored embeddings key is not client-readable
// (migration 063), so it is loaded with the service role, only after the admin
// check, for the verified caller's account. Saving and indexing the document
// stay on the caller's RLS client; the key is never returned.

const h = vi.hoisted(() => ({
  role: 'admin',
  accountId: 'acc-1',
  authFailure: false,
  inserts: [] as Record<string, unknown>[],
  keyLoads: [] as { db: unknown; accountId: string }[],
  adminInvocations: 0,
  ingest: [] as { db: unknown; accountId: string; embeddingsApiKey: unknown }[],
}))

const USER_CLIENT = vi.hoisted(() => ({ __client: 'user' }) as Record<string, unknown>)
const ADMIN_CLIENT = vi.hoisted(() => ({ __client: 'service-role' }))
const RANK: Record<string, number> = { viewer: 1, agent: 2, admin: 3, owner: 4 }

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }),
  },
}))

vi.mock('@/lib/auth/account', () => {
  USER_CLIENT.from = () => {
    const b: Record<string, unknown> = {}
    b.insert = (row: Record<string, unknown>) => {
      h.inserts.push(row)
      return b
    }
    b.select = () => b
    b.single = async () => ({ data: { id: 'doc-1' }, error: null })
    return b
  }
  const caller = () => ({ accountId: h.accountId, userId: 'user-1', role: h.role, supabase: USER_CLIENT })
  return {
    getCurrentAccount: async () => {
      if (h.authFailure) throw Object.assign(new Error('Unauthorized'), { status: 401 })
      return caller()
    },
    requireRole: async (min: string) => {
      if (h.authFailure) throw Object.assign(new Error('Unauthorized'), { status: 401 })
      if (RANK[h.role] < RANK[min]) throw Object.assign(new Error('Forbidden'), { status: 403 })
      return caller()
    },
    toErrorResponse: (err: unknown) => ({
      body: { error: err instanceof Error ? err.message : 'error' },
      status: (err as { status?: number })?.status ?? 500,
    }),
  }
})

vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => {
    h.adminInvocations += 1
    return ADMIN_CLIENT
  },
}))

vi.mock('@/lib/ai/config', () => ({
  loadEmbeddingsKey: async (db: unknown, accountId: string) => {
    h.keyLoads.push({ db, accountId })
    return { key: 'sk-embed-plaintext', corrupt: false }
  },
}))

vi.mock('@/lib/ai/knowledge', () => ({
  ingestDocument: async (
    db: unknown,
    accountId: string,
    cfg: { embeddingsApiKey: unknown },
  ) => {
    h.ingest.push({ db, accountId, embeddingsApiKey: cfg.embeddingsApiKey })
    return { keywordOnly: false, embedError: null }
  },
}))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function create(body: Record<string, unknown> = { title: 'Returns', content: '30 days.' }) {
  return POST(
    new Request('http://t/api/ai/knowledge', { method: 'POST', body: JSON.stringify(body) }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  __resetRateLimitForTests()
  h.role = 'admin'
  h.accountId = 'acc-1'
  h.authFailure = false
  h.inserts = []
  h.keyLoads = []
  h.adminInvocations = 0
  h.ingest = []
})

describe('POST /api/ai/knowledge — secret access', () => {
  it('loads the embeddings key with the service role, for the caller\'s own account', async () => {
    const res = await create()

    expect(res.status).toBe(200)
    expect(h.keyLoads).toEqual([{ db: ADMIN_CLIENT, accountId: 'acc-1' }])
  })

  it('saves and indexes the document on the caller\'s RLS client, in the caller\'s account', async () => {
    await create()

    expect(h.inserts).toEqual([
      { account_id: 'acc-1', created_by: 'user-1', title: 'Returns', content: '30 days.' },
    ])
    expect(h.ingest).toEqual([
      { db: USER_CLIENT, accountId: 'acc-1', embeddingsApiKey: 'sk-embed-plaintext' },
    ])
  })

  it('scopes the key read to the verified caller\'s account', async () => {
    h.accountId = 'acc-2'

    await create()

    expect(h.keyLoads).toEqual([{ db: ADMIN_CLIENT, accountId: 'acc-2' }])
  })

  it('never returns the embeddings key', async () => {
    const res = await create()

    expect(JSON.stringify(res.body)).not.toContain('sk-embed-plaintext')
  })

  describe('the service role is never reached before authorization and validation', () => {
    it.each(['viewer', 'agent'])('a %s → 403, nothing saved', async (role) => {
      h.role = role

      const res = await create()

      expect(res.status).toBe(403)
      expect(h.inserts).toEqual([])
      expect(h.keyLoads).toEqual([])
      expect(h.adminInvocations).toBe(0)
    })

    it('no session → 401', async () => {
      h.authFailure = true

      const res = await create()

      expect(res.status).toBe(401)
      expect(h.keyLoads).toEqual([])
      expect(h.adminInvocations).toBe(0)
    })

    it('missing title or content → 400', async () => {
      const res = await create({ title: '', content: 'x' })

      expect(res.status).toBe(400)
      expect(h.inserts).toEqual([])
      expect(h.keyLoads).toEqual([])
      expect(h.adminInvocations).toBe(0)
    })
  })
})
