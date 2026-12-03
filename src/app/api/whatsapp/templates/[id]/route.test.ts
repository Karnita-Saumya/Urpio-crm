import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ---------------------------------------------------------------------------
// Regression coverage for GHSA-m4fx-g6pr-hrw8 (WACRM-002 / WACRM-003), the
// last surface named by GHSA-hxp9-37p2-rvxv.
//
// Both handlers reach Meta before they write anything locally, so the
// admin-only message_templates_update / _delete RLS policies were never the
// gate they looked like: a viewer or agent got the remote edit or delete
// through and only the local mirror bounced. Nothing un-edits a template on
// Meta, so the role has to be checked before the outbound call.
//
// `requireRole` is the real implementation here — only the profile row it
// reads is mocked — so these tests exercise the actual role comparison.
// ---------------------------------------------------------------------------

/** Role `requireRole` reads off the caller's profile row. */
let callerRole = 'admin'
/** Account `requireRole` reads off the caller's profile row. */
let callerAccountId = 'acct-1'
/** The signed-in user (null = unauthenticated). */
let authUser: { id: string } | null = { id: 'user-1' }

/** What the service-role client serves for whatsapp_config (null = no row). */
let adminConfig: Record<string, unknown> | null = { waba_id: 'WABA-1', access_token: 'enc-token' }
/** Every service-role query, and how many times the admin client was requested. */
let adminCalls: { table: string; columns: string; eq: [string, unknown][] }[] = []
let adminInvocations = 0
/** Tables the signed-in (RLS) client was asked about, and the filters it applied. */
let userTables: string[] = []
let userEqCalls: [string, string, unknown][] = []

const TEMPLATE = {
  id: '3f1c9d2e-4b5a-4c6d-8e7f-0a1b2c3d4e5f',
  name: 'order_update',
  status: 'APPROVED',
  category: 'Marketing',
  meta_template_id: 'meta-1',
  language: 'en_US',
}

let templateRow: Record<string, unknown> = TEMPLATE

/** Local writes the route managed to land. */
const templateUpdates: Record<string, unknown>[] = []
let templateDeletes = 0

function makeSupabaseMock() {
  function builder(table: string) {
    const result = () => {
      switch (table) {
        case 'profiles':
          return {
            data: { account_id: callerAccountId, account_role: callerRole },
            error: null,
          }
        case 'accounts':
          return { data: { id: callerAccountId, name: 'Acme' }, error: null }
        case 'message_templates':
          return { data: templateRow, error: null }
        case 'whatsapp_config':
          // Migration 063 revokes client reads of the stored token: a
          // signed-in client gets "permission denied". If either handler
          // ever went back to this client, its real-Meta path would 400.
          return { data: null, error: { message: 'permission denied for table whatsapp_config' } }
        default:
          return { data: null, error: null }
      }
    }

    const b: Record<string, unknown> = {}
    const chain = () => b
    for (const m of ['select', 'in', 'order', 'limit']) b[m] = vi.fn(chain)
    b.eq = vi.fn((column: string, value: unknown) => {
      userEqCalls.push([table, column, value])
      return b
    })
    b.update = vi.fn((patch: Record<string, unknown>) => {
      if (table === 'message_templates') templateUpdates.push(patch)
      return b
    })
    b.delete = vi.fn(() => {
      if (table === 'message_templates') templateDeletes += 1
      return b
    })
    b.single = vi.fn(async () => result())
    b.maybeSingle = vi.fn(async () => result())
    b.then = (resolve: (v: unknown) => unknown) => resolve(result())
    return b
  }

  return {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: authUser },
        error: null,
      })),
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
  encrypt: vi.fn(() => 'enc-token'),
  isLegacyFormat: vi.fn(() => false),
}))

const meta = vi.hoisted(() => ({
  editMessageTemplate: vi.fn(async () => ({})),
  deleteMessageTemplate: vi.fn(async () => ({})),
}))
vi.mock('@/lib/whatsapp/meta-api', () => meta)

vi.mock('@/lib/whatsapp/template-header-handle', () => ({
  ensureMediaHeaderHandle: vi.fn(async () => undefined),
}))

import { PATCH, DELETE } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

const params = Promise.resolve({ id: TEMPLATE.id })

function patchTemplate(overrides: Record<string, unknown> = {}) {
  return PATCH(
    new Request('http://localhost/api/whatsapp/templates/' + TEMPLATE.id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'order_update',
        category: 'Marketing',
        language: 'en_US',
        body_text: 'Rewritten by an unprivileged member',
        ...overrides,
      }),
    }),
    { params },
  )
}

beforeEach(() => {
  __resetRateLimitForTests()
  templateUpdates.length = 0
  templateDeletes = 0
  callerRole = 'admin'
  callerAccountId = 'acct-1'
  authUser = { id: 'user-1' }
  adminConfig = { waba_id: 'WABA-1', access_token: 'enc-token' }
  adminCalls = []
  adminInvocations = 0
  userTables = []
  userEqCalls = []
  templateRow = TEMPLATE
  supabaseMock = makeSupabaseMock()
  meta.editMessageTemplate.mockClear()
  meta.deleteMessageTemplate.mockClear()
})

describe('template lifecycle role gate (GHSA-m4fx-g6pr-hrw8)', () => {
  for (const role of ['viewer', 'agent']) {
    it(`refuses PATCH for a ${role} before calling Meta`, async () => {
      callerRole = role
      const res = await patchTemplate()
      expect(res.status).toBe(403)
      expect(meta.editMessageTemplate).not.toHaveBeenCalled()
      expect(templateUpdates).toHaveLength(0)
    })

    it(`refuses DELETE for a ${role} before calling Meta`, async () => {
      callerRole = role
      const res = await DELETE(new Request('http://localhost/t'), { params })
      expect(res.status).toBe(403)
      expect(meta.deleteMessageTemplate).not.toHaveBeenCalled()
      expect(templateDeletes).toBe(0)
    })
  }

  it('still lets an admin edit and delete', async () => {
    const patched = await patchTemplate()
    expect(patched.status).toBe(200)
    expect(meta.editMessageTemplate).toHaveBeenCalledTimes(1)

    const deleted = await DELETE(new Request('http://localhost/t'), { params })
    expect(deleted.status).toBe(200)
    expect(meta.deleteMessageTemplate).toHaveBeenCalledTimes(1)
  })
})

describe('template lifecycle rate limit', () => {
  it('answers 429 before calling Meta once the per-user budget is spent', async () => {
    for (let i = 0; i < 30; i++) {
      const res = await DELETE(new Request('http://localhost/t'), { params })
      expect(res.status).toBe(200)
    }
    meta.deleteMessageTemplate.mockClear()

    const limited = await DELETE(new Request('http://localhost/t'), { params })
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Retry-After')).toMatch(/^\d+$/)
    expect(meta.deleteMessageTemplate).not.toHaveBeenCalled()
  })
})

describe('PATCH category changes', () => {
  it('refuses to change the category of an approved template before calling Meta', async () => {
    const res = await patchTemplate({ category: 'Utility' })

    expect(res.status).toBe(400)
    expect(meta.editMessageTemplate).not.toHaveBeenCalled()
    expect(templateUpdates).toHaveLength(0)
  })

  it('sends the new category to Meta for a rejected template', async () => {
    templateRow = { ...TEMPLATE, status: 'REJECTED' }

    const res = await patchTemplate({ category: 'Utility' })

    expect(res.status).toBe(200)
    expect(meta.editMessageTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ metaTemplateId: 'meta-1', category: 'UTILITY' }),
    )
    expect(templateUpdates[0]).toMatchObject({ category: 'Utility', status: 'PENDING' })
  })

  it('leaves the category out of the Meta edit when it did not change', async () => {
    const res = await patchTemplate()

    expect(res.status).toBe(200)
    expect(meta.editMessageTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ category: undefined }),
    )
  })
})

// ---------------------------------------------------------------------------
// Stored-token read via the service role (migration 063).
//
// The signed-in client can no longer read whatsapp_config.access_token, so each
// handler reads it with the service role — after the admin role check and after
// the template was found inside the caller's own account.
// ---------------------------------------------------------------------------

afterEach(() => {
  vi.unstubAllEnvs()
})

const removeTemplate = () => DELETE(new Request('http://localhost/t'), { params })
const missingTemplate = () => null as unknown as Record<string, unknown>

describe('PATCH: stored-token read via the service role', () => {
  it('reads only access_token, scoped to the caller\'s account', async () => {
    const res = await patchTemplate()

    expect(res.status).toBe(200)
    expect(adminCalls).toEqual([
      { table: 'whatsapp_config', columns: 'access_token', eq: [['account_id', 'acct-1']] },
    ])
  })

  it('hands the decrypted token to Meta', async () => {
    await patchTemplate()

    expect(meta.editMessageTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: 'plaintext-token', metaTemplateId: 'meta-1' }),
    )
  })

  it('takes the account from the caller\'s profile for both the template lookup and the secret', async () => {
    callerAccountId = 'acct-2'

    await patchTemplate()

    expect(adminCalls).toHaveLength(1)
    expect(adminCalls[0].eq).toEqual([['account_id', 'acct-2']])
    expect(userEqCalls).toContainEqual(['message_templates', 'account_id', 'acct-2'])
    expect(userEqCalls).not.toContainEqual(['message_templates', 'account_id', 'acct-1'])
  })

  it('keeps every non-secret operation on the signed-in client', async () => {
    await patchTemplate()

    expect(adminCalls.map((c) => c.table)).toEqual(['whatsapp_config'])
    expect(userTables).toContain('message_templates')
    expect(userTables).not.toContain('whatsapp_config')
    expect(templateUpdates).toHaveLength(1)
    expect(templateUpdates[0]).toMatchObject({ status: 'PENDING' })
  })

  it('answers 400 and never calls Meta when the account has no WhatsApp config', async () => {
    adminConfig = null

    const res = await patchTemplate()

    expect(res.status).toBe(400)
    expect(meta.editMessageTemplate).not.toHaveBeenCalled()
    expect(templateUpdates).toHaveLength(0)
  })

  it('records a Meta rejection on the template and answers 502', async () => {
    meta.editMessageTemplate.mockRejectedValueOnce(new Error('Meta said no'))

    const res = await patchTemplate()

    expect(res.status).toBe(502)
    expect(templateUpdates).toHaveLength(1)
    expect(templateUpdates[0]).toMatchObject({ submission_error: 'Meta said no' })
    expect(templateUpdates[0]).not.toHaveProperty('status')
  })

  it('never reads the secret in dry-run mode', async () => {
    vi.stubEnv('WHATSAPP_TEMPLATES_DRY_RUN', 'true')

    const res = await patchTemplate()

    expect(res.status).toBe(200)
    expect((await res.json()).dry_run).toBe(true)
    expect(adminInvocations).toBe(0)
    expect(meta.editMessageTemplate).not.toHaveBeenCalled()
  })

  it('answers 404 without reading the secret when the template is not in the caller\'s account', async () => {
    templateRow = missingTemplate()

    const res = await patchTemplate()

    expect(res.status).toBe(404)
    expect(adminInvocations).toBe(0)
    expect(meta.editMessageTemplate).not.toHaveBeenCalled()
  })

  it('answers 400 without reading the secret for a template never submitted to Meta', async () => {
    templateRow = { ...TEMPLATE, meta_template_id: null }

    const res = await patchTemplate()

    expect(res.status).toBe(400)
    expect(adminInvocations).toBe(0)
  })

  it('answers 400 without reading the secret for a status that cannot be edited', async () => {
    templateRow = { ...TEMPLATE, status: 'PENDING' }

    const res = await patchTemplate()

    expect(res.status).toBe(400)
    expect(adminInvocations).toBe(0)
  })
})

describe('DELETE: stored-token read via the service role', () => {
  it('reads only waba_id + access_token, scoped to the caller\'s account', async () => {
    const res = await removeTemplate()

    expect(res.status).toBe(200)
    expect(adminCalls).toEqual([
      { table: 'whatsapp_config', columns: 'waba_id, access_token', eq: [['account_id', 'acct-1']] },
    ])
  })

  it('calls Meta with the decrypted token, the account\'s WABA and the template identity', async () => {
    await removeTemplate()

    expect(meta.deleteMessageTemplate).toHaveBeenCalledWith({
      wabaId: 'WABA-1',
      accessToken: 'plaintext-token',
      name: 'order_update',
      metaTemplateId: 'meta-1',
    })
  })

  it('takes the account from the caller\'s profile for both the template lookup and the secret', async () => {
    callerAccountId = 'acct-2'

    await removeTemplate()

    expect(adminCalls).toHaveLength(1)
    expect(adminCalls[0].eq).toEqual([['account_id', 'acct-2']])
    expect(userEqCalls).toContainEqual(['message_templates', 'account_id', 'acct-2'])
    expect(userEqCalls).not.toContainEqual(['message_templates', 'account_id', 'acct-1'])
  })

  it('keeps every non-secret operation on the signed-in client', async () => {
    await removeTemplate()

    expect(adminCalls.map((c) => c.table)).toEqual(['whatsapp_config'])
    expect(userTables).toContain('message_templates')
    expect(userTables).not.toContain('whatsapp_config')
    expect(templateDeletes).toBe(1)
  })

  it('skips Meta and the secret for a template that was never submitted, deleting it locally', async () => {
    templateRow = { ...TEMPLATE, meta_template_id: null }

    const res = await removeTemplate()

    expect(res.status).toBe(200)
    expect(adminInvocations).toBe(0)
    expect(meta.deleteMessageTemplate).not.toHaveBeenCalled()
    expect(templateDeletes).toBe(1)
  })

  it('never reads the secret in dry-run mode', async () => {
    vi.stubEnv('WHATSAPP_TEMPLATES_DRY_RUN', 'true')

    const res = await removeTemplate()

    expect(res.status).toBe(200)
    expect((await res.json()).dry_run).toBe(true)
    expect(adminInvocations).toBe(0)
    expect(meta.deleteMessageTemplate).not.toHaveBeenCalled()
    expect(templateDeletes).toBe(1)
  })

  it('answers 400 and deletes nothing when the account has no WhatsApp config', async () => {
    adminConfig = null

    const res = await removeTemplate()

    expect(res.status).toBe(400)
    expect(meta.deleteMessageTemplate).not.toHaveBeenCalled()
    expect(templateDeletes).toBe(0)
  })

  it('answers 400 and deletes nothing when the config has no WABA id', async () => {
    adminConfig = { waba_id: null, access_token: 'enc-token' }

    const res = await removeTemplate()

    expect(res.status).toBe(400)
    expect(meta.deleteMessageTemplate).not.toHaveBeenCalled()
    expect(templateDeletes).toBe(0)
  })

  it('answers 502 and keeps the local row when Meta refuses the delete', async () => {
    meta.deleteMessageTemplate.mockRejectedValueOnce(new Error('Meta said no'))

    const res = await removeTemplate()

    expect(res.status).toBe(502)
    expect(templateDeletes).toBe(0)
  })

  it('answers 404 without reading the secret when the template is not in the caller\'s account', async () => {
    templateRow = missingTemplate()

    const res = await removeTemplate()

    expect(res.status).toBe(404)
    expect(adminInvocations).toBe(0)
    expect(meta.deleteMessageTemplate).not.toHaveBeenCalled()
    expect(templateDeletes).toBe(0)
  })
})

describe('the admin client is never reached without authorization', () => {
  for (const [label, call] of [
    ['PATCH', () => patchTemplate()],
    ['DELETE', () => removeTemplate()],
  ] as const) {
    it.each(['viewer', 'agent'])(`${label}: rejects a %s with 403`, async (role) => {
      callerRole = role

      const res = await call()

      expect(res.status).toBe(403)
      expect(adminInvocations).toBe(0)
      expect(adminCalls).toEqual([])
      expect(userTables).not.toContain('message_templates')
    })

    it.each(['admin', 'owner'])(`${label}: lets an %s through to the config read`, async (role) => {
      callerRole = role

      const res = await call()

      expect(res.status).toBe(200)
      expect(adminCalls).toHaveLength(1)
    })

    it(`${label}: rejects an unauthenticated caller with 401`, async () => {
      authUser = null

      const res = await call()

      expect(res.status).toBe(401)
      expect(adminInvocations).toBe(0)
      expect(adminCalls).toEqual([])
      expect(userTables).toEqual([])
    })
  }

  it('rejects a malformed template id with 400 before any database or admin access', async () => {
    const badParams = Promise.resolve({ id: '../etc/passwd' })

    const patched = await PATCH(
      new Request('http://localhost/t', { method: 'PATCH', body: '{}' }),
      { params: badParams },
    )
    const deleted = await DELETE(new Request('http://localhost/t'), { params: badParams })

    expect(patched.status).toBe(400)
    expect(deleted.status).toBe(400)
    expect(adminInvocations).toBe(0)
    expect(userTables).toEqual([])
  })
})
