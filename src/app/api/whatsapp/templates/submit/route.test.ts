import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Write = {
  kind: 'insert' | 'update'
  row: Record<string, unknown>
  filters: [string, string, unknown][]
}

const writes: Write[] = []
let existingTemplate: Record<string, unknown> | null = null

// Caller identity the mocked signed-in client resolves.
let authUser: { id: string } | null = { id: 'user-1' }
let callerRole = 'admin'
let callerAccountId = 'acct-1'

// What the service-role client serves for whatsapp_config (null = no row).
let adminConfig: Record<string, unknown> | null = { waba_id: 'waba-1', access_token: 'enc' }
// Every service-role query, and how many times the admin client was requested.
let adminCalls: { table: string; columns: string; eq: [string, unknown][] }[] = []
let adminInvocations = 0
// Tables the signed-in (RLS) client was asked about.
let userTables: string[] = []

function makeSupabaseMock() {
  function builder(table: string) {
    let write: Write | null = null
    const result = () => {
      switch (table) {
        case 'profiles':
          return { data: { account_id: callerAccountId, account_role: callerRole }, error: null }
        case 'accounts':
          return { data: { id: callerAccountId, name: 'Acme' }, error: null }
        case 'whatsapp_config':
          // Migration 063 revokes client reads of the stored token: a
          // signed-in client gets "permission denied". If the route ever
          // went back to this client, the real-Meta tests would 400.
          return { data: null, error: { message: 'permission denied for table whatsapp_config' } }
        case 'message_templates':
          return write
            ? { data: { id: 'tpl-1', ...write.row }, error: null }
            : { data: existingTemplate, error: null }
        default:
          return { data: null, error: null }
      }
    }
    const b: Record<string, unknown> = {}
    b.select = vi.fn(() => b)
    for (const op of ['eq', 'is']) {
      b[op] = vi.fn((column: string, value: unknown) => {
        write?.filters.push([op, column, value])
        return b
      })
    }
    for (const kind of ['insert', 'update'] as const) {
      b[kind] = vi.fn((row: Record<string, unknown>) => {
        write = { kind, row, filters: [] }
        writes.push(write)
        return b
      })
    }
    b.single = vi.fn(async () => result())
    b.maybeSingle = vi.fn(async () => result())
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

const submitMessageTemplate = vi.fn()

vi.mock('@/lib/whatsapp/meta-api', () => ({
  submitMessageTemplate: (...args: unknown[]) => submitMessageTemplate(...args),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn(() => 'token'),
}))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function submit() {
  return POST(
    new Request('http://localhost/api/whatsapp/templates/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'order_update',
        category: 'Utility',
        language: 'en_US',
        body_text: 'Your order shipped.',
      }),
    }),
  )
}

beforeEach(() => {
  __resetRateLimitForTests()
  writes.length = 0
  existingTemplate = null
  authUser = { id: 'user-1' }
  callerRole = 'admin'
  callerAccountId = 'acct-1'
  adminConfig = { waba_id: 'waba-1', access_token: 'enc' }
  adminCalls = []
  adminInvocations = 0
  userTables = []
  submitMessageTemplate.mockReset()
  supabaseMock = makeSupabaseMock()
  vi.stubEnv('WHATSAPP_TEMPLATES_DRY_RUN', 'true')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('POST /api/whatsapp/templates/submit', () => {
  it('inserts a new template with the caller as author', async () => {
    const res = await submit()

    expect(res.status).toBe(200)
    expect(writes).toHaveLength(1)
    expect(writes[0].kind).toBe('insert')
    expect(writes[0].row).toMatchObject({
      account_id: 'acct-1',
      user_id: 'user-1',
      name: 'order_update',
      language: 'en_US',
    })
  })

  it('refuses to create a template whose name and language already exist linked to Meta', async () => {
    vi.stubEnv('WHATSAPP_TEMPLATES_DRY_RUN', 'false')
    existingTemplate = { id: 'tpl-teammate', status: 'APPROVED', meta_template_id: 'meta-9' }

    const res = await submit()

    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error).toContain('order_update')
    expect(submitMessageTemplate).not.toHaveBeenCalled()
    expect(writes).toHaveLength(0)
  })

  it('refuses a create over a non-draft row even without a Meta id', async () => {
    existingTemplate = { id: 'tpl-2', status: 'PENDING', meta_template_id: null }

    const res = await submit()

    expect(res.status).toBe(409)
    expect(writes).toHaveLength(0)
  })

  it('re-submits an unsubmitted draft in place without rewriting its author', async () => {
    existingTemplate = { id: 'tpl-draft', status: 'DRAFT', meta_template_id: null }

    const res = await submit()

    expect(res.status).toBe(200)
    expect(writes).toHaveLength(1)
    expect(writes[0].kind).toBe('update')
    expect(writes[0].row).not.toHaveProperty('user_id')
    expect(writes[0].row).toMatchObject({ status: 'PENDING' })
    expect(writes[0].filters).toEqual(
      expect.arrayContaining([
        ['eq', 'id', 'tpl-draft'],
        ['eq', 'account_id', 'acct-1'],
        ['is', 'meta_template_id', null],
      ]),
    )
  })

  it('records a Meta rejection on the existing draft only while it is still unlinked', async () => {
    vi.stubEnv('WHATSAPP_TEMPLATES_DRY_RUN', 'false')
    existingTemplate = { id: 'tpl-draft', status: 'DRAFT', meta_template_id: null }
    submitMessageTemplate.mockRejectedValue(new Error('Meta said no'))

    const res = await submit()

    expect(res.status).toBe(502)
    expect(writes).toHaveLength(1)
    expect(writes[0].kind).toBe('update')
    expect(writes[0].row).toMatchObject({
      status: 'DRAFT',
      meta_template_id: null,
      submission_error: 'Meta said no',
    })
    expect(writes[0].row).not.toHaveProperty('user_id')
    expect(writes[0].filters).toContainEqual(['is', 'meta_template_id', null])
  })

  it('records a Meta rejection of a brand-new template as an inserted draft', async () => {
    vi.stubEnv('WHATSAPP_TEMPLATES_DRY_RUN', 'false')
    submitMessageTemplate.mockRejectedValue(new Error('Meta said no'))

    const res = await submit()

    expect(res.status).toBe(502)
    expect(writes).toHaveLength(1)
    expect(writes[0].kind).toBe('insert')
    expect(writes[0].row).toMatchObject({ status: 'DRAFT', user_id: 'user-1' })
  })

  // ---- service-role config read (migration 063) -------------------------

  describe('stored-token read via the service role (real Meta path)', () => {
    beforeEach(() => {
      vi.stubEnv('WHATSAPP_TEMPLATES_DRY_RUN', 'false')
      submitMessageTemplate.mockResolvedValue({ id: 'meta-1', status: 'PENDING' })
    })

    it('reads only waba_id + access_token, scoped to the caller\'s account', async () => {
      const res = await submit()

      expect(res.status).toBe(200)
      expect((await res.json()).dry_run).toBe(false)
      expect(adminCalls).toEqual([
        { table: 'whatsapp_config', columns: 'waba_id, access_token', eq: [['account_id', 'acct-1']] },
      ])
    })

    it('takes the account from the caller\'s profile, not the payload', async () => {
      callerAccountId = 'acct-2'

      await submit()

      expect(adminCalls).toHaveLength(1)
      expect(adminCalls[0].eq).toEqual([['account_id', 'acct-2']])
    })

    it('keeps every non-secret operation on the signed-in client', async () => {
      await submit()

      // The admin client was used for the secret and nothing else…
      expect(adminCalls.map((c) => c.table)).toEqual(['whatsapp_config'])
      // …while the signed-in client did the template work and was never
      // asked for the secret table.
      expect(userTables).toContain('message_templates')
      expect(userTables).not.toContain('whatsapp_config')
      expect(writes).toHaveLength(1)
    })

    it('sends the decrypted token and the WABA id to Meta', async () => {
      await submit()

      expect(submitMessageTemplate).toHaveBeenCalledTimes(1)
      expect(submitMessageTemplate.mock.calls[0][0]).toMatchObject({
        wabaId: 'waba-1',
        accessToken: 'token',
      })
    })

    it('answers 400 and never calls Meta when the account has no WhatsApp config', async () => {
      adminConfig = null

      const res = await submit()

      expect(res.status).toBe(400)
      expect(submitMessageTemplate).not.toHaveBeenCalled()
      expect(writes).toHaveLength(0)
    })

    it('answers 400 and never calls Meta when the config has no WABA id', async () => {
      adminConfig = { waba_id: null, access_token: 'enc' }

      const res = await submit()

      expect(res.status).toBe(400)
      expect(submitMessageTemplate).not.toHaveBeenCalled()
      expect(writes).toHaveLength(0)
    })
  })

  describe('dry-run mode never reads the secret', () => {
    it('does not touch the admin client at all', async () => {
      const res = await submit() // beforeEach sets WHATSAPP_TEMPLATES_DRY_RUN=true

      expect(res.status).toBe(200)
      expect((await res.json()).dry_run).toBe(true)
      expect(adminInvocations).toBe(0)
      expect(userTables).not.toContain('whatsapp_config')
    })
  })

  describe('the admin client is never reached without authorization', () => {
    beforeEach(() => {
      vi.stubEnv('WHATSAPP_TEMPLATES_DRY_RUN', 'false')
      submitMessageTemplate.mockResolvedValue({ id: 'meta-1', status: 'PENDING' })
    })

    it.each(['viewer', 'agent'])('rejects a %s with 403', async (role) => {
      callerRole = role

      const res = await submit()

      expect(res.status).toBe(403)
      expect(adminInvocations).toBe(0)
      expect(adminCalls).toEqual([])
      expect(submitMessageTemplate).not.toHaveBeenCalled()
      expect(writes).toHaveLength(0)
    })

    it.each(['admin', 'owner'])('lets an %s through to the config read', async (role) => {
      callerRole = role

      const res = await submit()

      expect(res.status).toBe(200)
      expect(adminCalls).toHaveLength(1)
    })

    it('rejects an unauthenticated caller with 401', async () => {
      authUser = null

      const res = await submit()

      expect(res.status).toBe(401)
      expect(adminInvocations).toBe(0)
      expect(adminCalls).toEqual([])
      expect(userTables).toEqual([])
      expect(submitMessageTemplate).not.toHaveBeenCalled()
      expect(writes).toHaveLength(0)
    })
  })
})
