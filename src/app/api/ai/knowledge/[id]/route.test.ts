import { beforeEach, describe, expect, it, vi } from 'vitest'

// PATCH /api/ai/knowledge/[id] — the stored embeddings key is not
// client-readable (migration 063), so it is loaded with the service role, and
// only when re-indexing is actually needed: after the admin check, after the
// document was found (and updated) inside the caller's account, and only when
// the content changed. Everything else stays on the caller's RLS client.

const h = vi.hoisted(() => ({
  role: 'admin',
  accountId: 'acc-1',
  authFailure: false,
  // The row the account-scoped update matched (null = not in this account).
  updated: { id: 'doc-1' } as { id: string } | null,
  updates: [] as Record<string, unknown>[],
  updateFilters: [] as [string, unknown][],
  keyLoads: [] as { db: unknown; accountId: string }[],
  adminInvocations: 0,
  ingest: [] as { db: unknown; accountId: string; id: string }[],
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
    b.update = (patch: Record<string, unknown>) => {
      h.updates.push(patch)
      return b
    }
    b.eq = (column: string, value: unknown) => {
      h.updateFilters.push([column, value])
      return b
    }
    b.select = () => b
    b.maybeSingle = async () => ({ data: h.updated, error: null })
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
  ingestDocument: async (db: unknown, accountId: string, _cfg: unknown, id: string) => {
    h.ingest.push({ db, accountId, id })
    return { keywordOnly: false, embedError: null }
  },
}))

import { PATCH } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function patch(body: Record<string, unknown>, id = 'doc-1') {
  return PATCH(
    new Request(`http://t/api/ai/knowledge/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) },
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  __resetRateLimitForTests()
  h.role = 'admin'
  h.accountId = 'acc-1'
  h.authFailure = false
  h.updated = { id: 'doc-1' }
  h.updates = []
  h.updateFilters = []
  h.keyLoads = []
  h.adminInvocations = 0
  h.ingest = []
})

describe('PATCH /api/ai/knowledge/[id] — secret access', () => {
  it('loads the embeddings key with the service role when the content changed', async () => {
    const res = await patch({ content: 'New policy text.' })

    expect(res.status).toBe(200)
    expect(h.keyLoads).toEqual([{ db: ADMIN_CLIENT, accountId: 'acc-1' }])
  })

  it('updates and re-indexes on the caller\'s RLS client, scoped to the caller\'s account', async () => {
    await patch({ content: 'New policy text.' })

    expect(h.updateFilters).toEqual([
      ['account_id', 'acc-1'],
      ['id', 'doc-1'],
    ])
    expect(h.ingest).toEqual([{ db: USER_CLIENT, accountId: 'acc-1', id: 'doc-1' }])
  })

  it('scopes the key read to the verified caller\'s account', async () => {
    h.accountId = 'acc-2'

    await patch({ content: 'New policy text.' })

    expect(h.keyLoads).toEqual([{ db: ADMIN_CLIENT, accountId: 'acc-2' }])
  })

  it('does not read the key at all for a title-only change', async () => {
    const res = await patch({ title: 'Renamed' })

    expect(res.status).toBe(200)
    expect(h.keyLoads).toEqual([])
    expect(h.adminInvocations).toBe(0)
  })

  it('never returns the embeddings key', async () => {
    const res = await patch({ content: 'New policy text.' })

    expect(JSON.stringify(res.body)).not.toContain('sk-embed-plaintext')
  })

  describe('the service role is never reached before authorization and ownership', () => {
    it('a document outside the caller\'s account → 404', async () => {
      h.updated = null

      const res = await patch({ content: 'New policy text.' }, 'doc-of-another-account')

      expect(res.status).toBe(404)
      expect(h.keyLoads).toEqual([])
      expect(h.adminInvocations).toBe(0)
      expect(h.ingest).toEqual([])
    })

    it.each(['viewer', 'agent'])('a %s → 403, nothing updated', async (role) => {
      h.role = role

      const res = await patch({ content: 'New policy text.' })

      expect(res.status).toBe(403)
      expect(h.updates).toEqual([])
      expect(h.keyLoads).toEqual([])
      expect(h.adminInvocations).toBe(0)
    })

    it('no session → 401', async () => {
      h.authFailure = true

      const res = await patch({ content: 'New policy text.' })

      expect(res.status).toBe(401)
      expect(h.keyLoads).toEqual([])
      expect(h.adminInvocations).toBe(0)
    })
  })
})
