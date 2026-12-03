import { beforeEach, describe, expect, it, vi } from 'vitest'

// POST /api/ai/draft — the stored AI keys are not client-readable (migration
// 063), so the config is loaded with the service role. These tests pin WHEN
// that happens (only after the role and conversation-ownership checks), FOR
// WHOM (the verified caller's account), and that nothing else moves off the
// caller's RLS client — and that no key ever reaches the response.

const h = vi.hoisted(() => ({
  role: 'agent',
  accountId: 'acc-1',
  authFailure: false,
  // The conversation the caller's RLS client finds (null = not in this account).
  conversation: { id: 'conv-1' } as { id: string } | null,
  conversationFilters: [] as [string, unknown][],
  // What loadAiConfig returns, and every call it received.
  config: null as Record<string, unknown> | null,
  configLoads: [] as { db: unknown; accountId: string }[],
  contextDb: [] as unknown[],
  knowledgeDb: [] as unknown[],
  adminInvocations: 0,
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
    b.select = () => b
    b.eq = (column: string, value: unknown) => {
      h.conversationFilters.push([column, value])
      return b
    }
    b.maybeSingle = async () => ({ data: h.conversation, error: null })
    return b
  }
  return {
    requireRole: async (min: string) => {
      if (h.authFailure) throw Object.assign(new Error('Unauthorized'), { status: 401 })
      if (RANK[h.role] < RANK[min]) throw Object.assign(new Error('Forbidden'), { status: 403 })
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
  loadAiConfig: async (db: unknown, accountId: string) => {
    h.configLoads.push({ db, accountId })
    return h.config
  },
}))

vi.mock('@/lib/ai/context', () => ({
  buildConversationContext: async (db: unknown) => {
    h.contextDb.push(db)
    return [{ role: 'user', content: 'Where is my order?' }]
  },
}))

vi.mock('@/lib/ai/knowledge', () => ({
  retrieveKnowledge: async (db: unknown) => {
    h.knowledgeDb.push(db)
    return []
  },
}))

vi.mock('@/lib/ai/generate', () => ({
  generateReply: async () => ({ text: 'It ships tomorrow.', usage: { inputTokens: 1, outputTokens: 1 } }),
}))

vi.mock('@/lib/ai/usage', () => ({
  logAiUsage: async () => {},
}))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

const PLAINTEXT_KEY = 'sk-plaintext-provider-key'

function draft(conversationId = 'conv-1') {
  return POST(
    new Request('http://t/api/ai/draft', {
      method: 'POST',
      body: JSON.stringify({ conversation_id: conversationId }),
    }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  __resetRateLimitForTests()
  h.role = 'agent'
  h.accountId = 'acc-1'
  h.authFailure = false
  h.conversation = { id: 'conv-1' }
  h.conversationFilters = []
  h.configLoads = []
  h.contextDb = []
  h.knowledgeDb = []
  h.adminInvocations = 0
  h.config = {
    provider: 'openai',
    model: 'gpt-4o-mini',
    baseUrl: null,
    apiKey: PLAINTEXT_KEY,
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: false,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
    embeddingsApiKey: null,
  }
})

describe('POST /api/ai/draft — secret access', () => {
  it('loads the AI config with the service role, for the caller\'s own account', async () => {
    const res = await draft()

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ draft: 'It ships tomorrow.' })
    expect(h.configLoads).toEqual([{ db: ADMIN_CLIENT, accountId: 'acc-1' }])
  })

  it('checks the conversation by id AND account, on the caller\'s RLS client', async () => {
    await draft('conv-1')

    expect(h.conversationFilters).toEqual([
      ['id', 'conv-1'],
      ['account_id', 'acc-1'],
    ])
  })

  it('scopes both the ownership check and the key read to the verified caller\'s account', async () => {
    h.accountId = 'acc-2'

    await draft()

    expect(h.conversationFilters).toContainEqual(['account_id', 'acc-2'])
    expect(h.configLoads).toEqual([{ db: ADMIN_CLIENT, accountId: 'acc-2' }])
  })

  it('keeps conversation context and knowledge retrieval on the caller\'s RLS client', async () => {
    await draft()

    expect(h.contextDb).toEqual([USER_CLIENT])
    expect(h.knowledgeDb).toEqual([USER_CLIENT])
  })

  it('never returns the provider key', async () => {
    const res = await draft()

    expect(JSON.stringify(res.body)).not.toContain(PLAINTEXT_KEY)
  })

  it('answers 400 without a key in the body when AI is not configured', async () => {
    h.config = null

    const res = await draft()

    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code: 'ai_not_configured' })
  })

  describe('the service role is never reached before authorization and ownership', () => {
    it('a conversation outside the caller\'s account → 404', async () => {
      h.conversation = null

      const res = await draft('conv-of-another-account')

      expect(res.status).toBe(404)
      expect(h.configLoads).toEqual([])
      expect(h.adminInvocations).toBe(0)
    })

    it('a viewer → 403', async () => {
      h.role = 'viewer'

      const res = await draft()

      expect(res.status).toBe(403)
      expect(h.configLoads).toEqual([])
      expect(h.adminInvocations).toBe(0)
    })

    it('no session → 401', async () => {
      h.authFailure = true

      const res = await draft()

      expect(res.status).toBe(401)
      expect(h.configLoads).toEqual([])
      expect(h.adminInvocations).toBe(0)
    })
  })
})
