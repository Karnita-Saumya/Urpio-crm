import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const templateUpdates: { patch: Record<string, unknown>; id: unknown }[] = []
const templateInserts: Record<string, unknown>[] = []
let localTemplates: { id: string }[] = []

// Caller identity the mocked signed-in client resolves.
let authUser: { id: string } | null = { id: 'syncing-admin' }
let callerRole = 'admin'
let callerAccountId = 'acct-1'

// What the service-role client serves for whatsapp_config (null = no row).
let adminConfig: Record<string, unknown> | null = { waba_id: 'WABA-1', access_token: 'enc' }
// Every service-role query, and how many times the admin client was requested.
let adminCalls: { table: string; columns: string; eq: [string, unknown][] }[] = []
let adminInvocations = 0
// Tables the signed-in (RLS) client was asked about.
let userTables: string[] = []

function makeSupabaseMock() {
  function builder(table: string) {
    const filters: [string, unknown][] = []
    let pendingUpdate: Record<string, unknown> | null = null

    const result = () => {
      switch (table) {
        case 'profiles':
          return { data: { account_id: callerAccountId, account_role: callerRole }, error: null }
        case 'accounts':
          return { data: { id: callerAccountId, name: 'Acme' }, error: null }
        case 'whatsapp_config':
          // Migration 063 revokes client reads of the stored token: a
          // signed-in client gets "permission denied". If the route ever
          // went back to this client, every sync would 400.
          return { data: null, error: { message: 'permission denied for table whatsapp_config' } }
        case 'message_templates':
          return { data: localTemplates, error: null }
        default:
          return { data: null, error: null }
      }
    }

    const b: Record<string, unknown> = {}
    const chain = () => b
    for (const m of ['select', 'order', 'limit']) b[m] = vi.fn(chain)
    b.eq = vi.fn((column: string, value: unknown) => {
      filters.push([column, value])
      if (pendingUpdate && column === 'id') {
        templateUpdates.push({ patch: pendingUpdate, id: value })
      }
      return b
    })
    b.update = vi.fn((patch: Record<string, unknown>) => {
      pendingUpdate = patch
      return b
    })
    b.insert = vi.fn((row: Record<string, unknown>) => {
      if (table === 'message_templates') templateInserts.push(row)
      return b
    })
    b.single = vi.fn(async () => result())
    b.maybeSingle = vi.fn(async () => {
      if (table === 'message_templates') {
        return localTemplates.length > 1
          ? { data: null, error: { message: 'multiple rows returned' } }
          : { data: localTemplates[0] ?? null, error: null }
      }
      return result()
    })
    b.then = (resolve: (v: unknown) => unknown) =>
      resolve(pendingUpdate || table !== 'message_templates' ? { data: null, error: null } : result())
    return b
  }

  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: authUser }, error: null })),
    },
    from: vi.fn((table: string) => {
      userTables.push(table)
      return builder(table)
    }),
  }
}

let supabaseMock = makeSupabaseMock()

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => supabaseMock),
}))

// The service-role client: records exactly what the route asks it for.
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => {
    adminInvocations += 1
    return {
      from(table: string) {
        const call = { table, columns: '', eq: [] as [string, unknown][] }
        adminCalls.push(call)
        const chain = {
          select: (columns: string) => {
            call.columns = columns
            return chain
          },
          eq: (column: string, value: unknown) => {
            call.eq.push([column, value])
            return chain
          },
          single: async () =>
            adminConfig
              ? { data: adminConfig, error: null }
              : { data: null, error: { message: 'no rows' } },
        }
        return chain
      },
    }
  },
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn(() => 'plaintext-token'),
  encrypt: vi.fn(() => 'enc'),
  isLegacyFormat: vi.fn(() => false),
}))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

const META_TEMPLATE = {
  id: 'meta-1',
  name: 'order_update',
  language: 'en_US',
  status: 'APPROVED',
  category: 'UTILITY',
  components: [{ type: 'BODY', text: 'Hello {{1}}' }],
}

beforeEach(() => {
  __resetRateLimitForTests()
  templateUpdates.length = 0
  templateInserts.length = 0
  localTemplates = []
  authUser = { id: 'syncing-admin' }
  callerRole = 'admin'
  callerAccountId = 'acct-1'
  adminConfig = { waba_id: 'WABA-1', access_token: 'enc' }
  adminCalls = []
  adminInvocations = 0
  userTables = []
  supabaseMock = makeSupabaseMock()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ data: [META_TEMPLATE] }), { status: 200 })),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('POST /api/whatsapp/templates/sync', () => {
  it('updates an existing row without taking over its author', async () => {
    localTemplates = [{ id: 'local-1' }]

    const res = await POST()
    const body = await res.json()

    expect(body).toMatchObject({ success: true, updated: 1, inserted: 0 })
    expect(templateUpdates).toHaveLength(1)
    expect(templateUpdates[0].id).toBe('local-1')
    expect(templateUpdates[0].patch).not.toHaveProperty('user_id')
    expect(templateUpdates[0].patch).toMatchObject({
      account_id: 'acct-1',
      meta_template_id: 'meta-1',
      status: 'APPROVED',
    })
  })

  it('records the syncing admin as the author of a newly imported row', async () => {
    const res = await POST()
    const body = await res.json()

    expect(body).toMatchObject({ success: true, inserted: 1, updated: 0 })
    expect(templateInserts[0]).toMatchObject({
      account_id: 'acct-1',
      user_id: 'syncing-admin',
      name: 'order_update',
    })
  })

  it('still syncs when the account holds duplicate rows for the same name and language', async () => {
    localTemplates = [{ id: 'newest' }, { id: 'older' }]

    const res = await POST()
    const body = await res.json()

    expect(body).toMatchObject({ success: true, updated: 1, errors: [] })
    expect(templateUpdates[0].id).toBe('newest')
  })

  // ---- service-role config read (migration 063) -------------------------

  const fetchMock = () => globalThis.fetch as unknown as ReturnType<typeof vi.fn>

  describe('stored-token read via the service role', () => {
    it('reads only waba_id + access_token, scoped to the caller\'s account', async () => {
      const res = await POST()

      expect((await res.json()).success).toBe(true)
      expect(adminCalls).toEqual([
        { table: 'whatsapp_config', columns: 'waba_id, access_token', eq: [['account_id', 'acct-1']] },
      ])
    })

    it('takes the account from the caller\'s profile', async () => {
      callerAccountId = 'acct-2'

      await POST()

      expect(adminCalls).toHaveLength(1)
      expect(adminCalls[0].eq).toEqual([['account_id', 'acct-2']])
    })

    it('keeps every non-secret operation on the signed-in client', async () => {
      await POST()

      // The admin client served the secret and nothing else…
      expect(adminCalls.map((c) => c.table)).toEqual(['whatsapp_config'])
      // …while the signed-in client did the template work and was never
      // asked for the secret table.
      expect(userTables).toContain('message_templates')
      expect(userTables).not.toContain('whatsapp_config')
      expect(templateInserts).toHaveLength(1)
    })

    it('calls Meta with the decrypted token against the account\'s WABA', async () => {
      await POST()

      expect(fetchMock()).toHaveBeenCalledTimes(1)
      const [url, init] = fetchMock().mock.calls[0] as [string, { headers: Record<string, string> }]
      expect(url).toContain('/WABA-1/message_templates')
      expect(init.headers.Authorization).toBe('Bearer plaintext-token')
    })

    it('answers 400 and never calls Meta when the account has no WhatsApp config', async () => {
      adminConfig = null

      const res = await POST()

      expect(res.status).toBe(400)
      expect(fetchMock()).not.toHaveBeenCalled()
      expect(templateInserts).toHaveLength(0)
      expect(templateUpdates).toHaveLength(0)
    })

    it('answers 400 and never calls Meta when the config has no WABA id', async () => {
      adminConfig = { waba_id: null, access_token: 'enc' }

      const res = await POST()

      expect(res.status).toBe(400)
      expect(fetchMock()).not.toHaveBeenCalled()
      expect(templateInserts).toHaveLength(0)
    })

    it('surfaces a Meta API failure as 502 without touching local templates', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(JSON.stringify({ error: { message: 'Invalid OAuth token' } }), {
              status: 401,
            }),
        ),
      )

      const res = await POST()

      expect(res.status).toBe(502)
      expect((await res.json()).error).toBe('Invalid OAuth token')
      expect(templateInserts).toHaveLength(0)
      expect(templateUpdates).toHaveLength(0)
    })
  })

  describe('the admin client is never reached without authorization', () => {
    it.each(['viewer', 'agent'])('rejects a %s with 403', async (role) => {
      callerRole = role

      const res = await POST()

      expect(res.status).toBe(403)
      expect(adminInvocations).toBe(0)
      expect(adminCalls).toEqual([])
      expect(fetchMock()).not.toHaveBeenCalled()
      expect(templateInserts).toHaveLength(0)
      expect(templateUpdates).toHaveLength(0)
    })

    it.each(['admin', 'owner'])('lets an %s through to the config read', async (role) => {
      callerRole = role

      const res = await POST()

      expect(res.status).toBe(200)
      expect(adminCalls).toHaveLength(1)
    })

    it('rejects an unauthenticated caller with 401', async () => {
      authUser = null

      const res = await POST()

      expect(res.status).toBe(401)
      expect(adminInvocations).toBe(0)
      expect(adminCalls).toEqual([])
      expect(userTables).toEqual([])
      expect(fetchMock()).not.toHaveBeenCalled()
      expect(templateInserts).toHaveLength(0)
    })
  })
})
