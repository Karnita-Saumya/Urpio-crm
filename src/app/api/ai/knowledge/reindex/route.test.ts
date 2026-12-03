import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  docs: [] as { id: string; content: string }[],
  corrupt: false,
  ingest: vi.fn(),
  // Caller authorization.
  role: 'admin',
  accountId: 'acc-1',
  // Which client loadEmbeddingsKey received, and for which account.
  keyLoads: [] as { db: unknown; accountId: string }[],
  adminInvocations: 0,
  // The filters the caller's RLS client applied to the document listing.
  docFilters: [] as [string, unknown][],
}))

// Sentinels so the tests can tell the two clients apart.
const ADMIN_CLIENT = { __client: 'service-role' }
const USER_CLIENT = vi.hoisted(() => ({ __client: 'user' }) as Record<string, unknown>)

const RANK: Record<string, number> = { viewer: 1, agent: 2, admin: 3, owner: 4 }

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))

vi.mock('@/lib/auth/account', () => {
  // The caller's RLS client: only the document listing goes through it.
  USER_CLIENT.from = () => ({
    select: () => ({
      eq: async (column: string, value: unknown) => {
        h.docFilters.push([column, value])
        return { data: h.docs, error: null }
      },
    }),
  })
  return {
    requireRole: async (min: string) => {
      if (RANK[h.role] < RANK[min]) {
        throw Object.assign(new Error('Forbidden'), { status: 403 })
      }
      return { accountId: h.accountId, userId: 'user-1', role: h.role, supabase: USER_CLIENT }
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
    return { key: 'sk-embed', corrupt: h.corrupt }
  },
}))

vi.mock('@/lib/ai/knowledge', () => ({ ingestDocument: h.ingest }))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function reindex() {
  return POST() as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  __resetRateLimitForTests()
  h.role = 'admin'
  h.accountId = 'acc-1'
  h.keyLoads = []
  h.adminInvocations = 0
  h.docFilters = []
  h.corrupt = false
  h.docs = [
    { id: 'doc-1', content: 'one' },
    { id: 'doc-2', content: 'two' },
    { id: 'doc-3', content: 'three' },
  ]
  h.ingest.mockReset()
  h.ingest.mockResolvedValue({ keywordOnly: false, embedError: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('POST /api/ai/knowledge/reindex', () => {
  it('reindexes every document', async () => {
    const res = await reindex()
    expect(res.body).toEqual({
      success: true,
      reindexed: 3,
      total: 3,
      failed: [],
      keyword_only: [],
    })
  })

  it('keeps going past a failing document and reports it', async () => {
    h.ingest.mockImplementation(async (_db, _acct, _cfg, id: string) => {
      if (id === 'doc-1') throw new Error('insert failed')
      return { keywordOnly: false, embedError: null }
    })
    const res = await reindex()
    expect(h.ingest).toHaveBeenCalledTimes(3)
    expect(res.body).toMatchObject({
      success: false,
      reindexed: 2,
      total: 3,
      failed: ['doc-1'],
    })
  })

  it('reports keyword-only documents separately from failures', async () => {
    h.ingest.mockImplementation(async (_db, _acct, _cfg, id: string) =>
      id === 'doc-2'
        ? { keywordOnly: true, embedError: new Error('rate limited') }
        : { keywordOnly: false, embedError: null },
    )
    const res = await reindex()
    expect(res.body).toMatchObject({
      success: true,
      reindexed: 3,
      failed: [],
      keyword_only: ['doc-2'],
    })
  })

  it('stops before indexing when the embeddings key is corrupt', async () => {
    h.corrupt = true
    const res = await reindex()
    expect(h.ingest).not.toHaveBeenCalled()
    expect(res.body).toMatchObject({ success: false, reindexed: 0 })
  })
})

// ---------------------------------------------------------------------------
// Secret-column access (migration 063): only the embeddings-key read uses the
// service role; listing and re-indexing stay on the caller's RLS client.
// ---------------------------------------------------------------------------

describe('POST /api/ai/knowledge/reindex — secrets', () => {
  it('loads the embeddings key with the service role, for the caller\'s own account', async () => {
    await reindex()

    expect(h.keyLoads).toEqual([{ db: ADMIN_CLIENT, accountId: 'acc-1' }])
  })

  it('scopes the key read to the account of the verified caller', async () => {
    h.accountId = 'acc-2'

    await reindex()

    expect(h.keyLoads).toEqual([{ db: ADMIN_CLIENT, accountId: 'acc-2' }])
  })

  it('keeps the document listing and re-indexing on the caller\'s RLS client', async () => {
    await reindex()

    expect(h.docFilters).toEqual([['account_id', 'acc-1']])
    expect(h.ingest).toHaveBeenCalledTimes(3)
    for (const call of h.ingest.mock.calls) {
      expect(call[0]).toBe(USER_CLIENT)
      expect(call[1]).toBe('acc-1')
    }
  })

  it('never returns the embeddings key', async () => {
    const res = await reindex()

    expect(JSON.stringify(res.body)).not.toContain('sk-embed')
  })

  it.each(['viewer', 'agent'])(
    'refuses a %s with 403: the key is never read and nothing is indexed',
    async (role) => {
      h.role = role

      const res = await reindex()

      expect(res.status).toBe(403)
      expect(h.keyLoads).toEqual([])
      expect(h.adminInvocations).toBe(0)
      expect(h.ingest).not.toHaveBeenCalled()
    },
  )
})
