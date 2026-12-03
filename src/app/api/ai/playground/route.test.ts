import { beforeEach, describe, expect, it, vi } from 'vitest'

// POST /api/ai/playground — the stored AI keys are not client-readable
// (migration 063), so the config is loaded with the service role, only after
// the role check and input validation, for the verified caller's account.
// Knowledge retrieval stays on the caller's RLS client; no key is returned.

const h = vi.hoisted(() => ({
  role: 'agent',
  accountId: 'acc-1',
  authFailure: false,
  config: null as Record<string, unknown> | null,
  configLoads: [] as { db: unknown; accountId: string; opts: unknown }[],
  knowledgeDb: [] as unknown[],
  adminInvocations: 0,
}))

const USER_CLIENT = vi.hoisted(() => ({ __client: 'user' }))
const ADMIN_CLIENT = vi.hoisted(() => ({ __client: 'service-role' }))
const RANK: Record<string, number> = { viewer: 1, agent: 2, admin: 3, owner: 4 }

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }),
  },
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: async (min: string) => {
    if (h.authFailure) throw Object.assign(new Error('Unauthorized'), { status: 401 })
    if (RANK[h.role] < RANK[min]) throw Object.assign(new Error('Forbidden'), { status: 403 })
    return { accountId: h.accountId, userId: 'user-1', role: h.role, supabase: USER_CLIENT }
  },
  toErrorResponse: (err: unknown) => ({
    body: { error: err instanceof Error ? err.message : 'error' },
    status: (err as { status?: number })?.status ?? 500,
  }),
}))

vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => {
    h.adminInvocations += 1
    return ADMIN_CLIENT
  },
}))

vi.mock('@/lib/ai/config', () => ({
  loadAiConfig: async (db: unknown, accountId: string, opts: unknown) => {
    h.configLoads.push({ db, accountId, opts })
    return h.config
  },
}))

vi.mock('@/lib/ai/knowledge', () => ({
  retrieveKnowledge: async (db: unknown) => {
    h.knowledgeDb.push(db)
    return []
  },
}))

vi.mock('@/lib/ai/generate', () => ({
  generateReply: async () => ({ text: 'Hello! How can I help?', handoff: false }),
}))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

const PLAINTEXT_KEY = 'sk-plaintext-provider-key'

function chat(messages: unknown = [{ role: 'user', content: 'hi' }]) {
  return POST(
    new Request('http://t/api/ai/playground', {
      method: 'POST',
      body: JSON.stringify({ messages }),
    }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  __resetRateLimitForTests()
  h.role = 'agent'
  h.accountId = 'acc-1'
  h.authFailure = false
  h.configLoads = []
  h.knowledgeDb = []
  h.adminInvocations = 0
  h.config = {
    provider: 'openai',
    model: 'gpt-4o-mini',
    baseUrl: null,
    apiKey: PLAINTEXT_KEY,
    systemPrompt: null,
    isActive: false,
    autoReplyEnabled: false,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
    embeddingsApiKey: null,
  }
})

describe('POST /api/ai/playground — secret access', () => {
  it('loads the config with the service role, for the caller\'s account (master switch ignored)', async () => {
    const res = await chat()

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ reply: 'Hello! How can I help?', handoff: false })
    expect(h.configLoads).toEqual([
      { db: ADMIN_CLIENT, accountId: 'acc-1', opts: { requireActive: false } },
    ])
  })

  it('scopes the key read to the verified caller\'s account', async () => {
    h.accountId = 'acc-2'

    await chat()

    expect(h.configLoads[0]).toMatchObject({ db: ADMIN_CLIENT, accountId: 'acc-2' })
  })

  it('keeps knowledge retrieval on the caller\'s RLS client', async () => {
    await chat()

    expect(h.knowledgeDb).toEqual([USER_CLIENT])
  })

  it('never returns the provider key', async () => {
    const res = await chat()

    expect(JSON.stringify(res.body)).not.toContain(PLAINTEXT_KEY)
  })

  describe('the service role is never reached before authorization and validation', () => {
    it('a viewer → 403', async () => {
      h.role = 'viewer'

      const res = await chat()

      expect(res.status).toBe(403)
      expect(h.configLoads).toEqual([])
      expect(h.adminInvocations).toBe(0)
    })

    it('no session → 401', async () => {
      h.authFailure = true

      const res = await chat()

      expect(res.status).toBe(401)
      expect(h.configLoads).toEqual([])
      expect(h.adminInvocations).toBe(0)
    })

    it('no usable messages → 400', async () => {
      const res = await chat([{ role: 'system', content: 'ignored' }])

      expect(res.status).toBe(400)
      expect(h.configLoads).toEqual([])
      expect(h.adminInvocations).toBe(0)
    })
  })
})
