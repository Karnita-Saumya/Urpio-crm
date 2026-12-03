import { beforeEach, describe, expect, it, vi } from 'vitest'

let callerRole = 'admin'
let signedIn = true
let callerAccountId = 'acct-1'

// Another account that already holds the phone number (null = nobody does).
let claimedByOtherAccount: Record<string, unknown> | null = null
// Tables the signed-in (RLS) client was asked to READ (select terminals).
let userReads: string[] = []

const configInserts: Record<string, unknown>[] = []
const configUpdates: Record<string, unknown>[] = []
let configDeletes = 0

const STORED_CONFIG = {
  id: 'cfg-1',
  phone_number_id: '111222333',
  waba_id: '444555666',
  access_token: 'enc-token',
  status: 'connected',
  registered_at: null,
  verify_token: null as string | null,
}

let storedConfig: Omit<typeof STORED_CONFIG, 'registered_at'> & {
  registered_at: string | null
} | null = null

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
        case 'whatsapp_config':
          // Migration 063 revokes client reads of the stored token: a
          // signed-in client gets "permission denied". The route reads the
          // account's own config with the service role instead; if it ever
          // went back to this client, GET would report "not connected" and
          // a save would lose the stored verify token. (Writes — insert,
          // update, delete — still go through this client and are unaffected.)
          return { data: null, error: { message: 'permission denied for table whatsapp_config' } }
        default:
          return { data: null, error: null }
      }
    }

    const b: Record<string, unknown> = {}
    const chain = () => b
    for (const m of ['select', 'eq', 'neq']) b[m] = vi.fn(chain)
    b.insert = vi.fn((row: Record<string, unknown>) => {
      if (table === 'whatsapp_config') configInserts.push(row)
      return b
    })
    b.update = vi.fn((patch: Record<string, unknown>) => {
      if (table === 'whatsapp_config') configUpdates.push(patch)
      return b
    })
    b.delete = vi.fn(() => {
      if (table === 'whatsapp_config') configDeletes += 1
      return b
    })
    b.single = vi.fn(async () => {
      userReads.push(table)
      return result()
    })
    b.maybeSingle = vi.fn(async () => {
      userReads.push(table)
      return result()
    })
    b.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null })
    return b
  }

  return {
    auth: {
      getUser: vi.fn(async () =>
        signedIn
          ? { data: { user: { id: 'user-1' } }, error: null }
          : { data: { user: null }, error: { message: 'no session' } },
      ),
    },
    from: vi.fn((table: string) => builder(table)),
  }
}

let supabaseMock = makeSupabaseMock()

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => supabaseMock),
}))

const serviceRole = vi.hoisted(() => ({
  lookups: 0,
  // Every service-role query the route made, in order.
  calls: [] as {
    table: string
    columns: string
    eq: [string, unknown][]
    neq: [string, unknown][]
  }[],
}))

// The route's own service-role client (built on @supabase/supabase-js). It
// makes two kinds of read, told apart by whether `.neq()` was applied:
//   - the number-claim check ("does ANOTHER account hold this number?") uses
//     .neq('account_id', …) and gets `claimedByOtherAccount`;
//   - the account's own config read has no .neq() and gets `storedConfig`.
vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    from: vi.fn((table: string) => {
      serviceRole.lookups += 1
      const call = {
        table,
        columns: '',
        eq: [] as [string, unknown][],
        neq: [] as [string, unknown][],
      }
      serviceRole.calls.push(call)
      const b: Record<string, unknown> = {}
      b.select = vi.fn((columns: string) => {
        call.columns = columns
        return b
      })
      b.eq = vi.fn((column: string, value: unknown) => {
        call.eq.push([column, value])
        return b
      })
      b.neq = vi.fn((column: string, value: unknown) => {
        call.neq.push([column, value])
        return b
      })
      b.maybeSingle = vi.fn(async () => ({
        data: call.neq.length > 0 ? claimedByOtherAccount : storedConfig,
        error: null,
      }))
      return b
    }),
  })),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn(() => 'plaintext-token'),
  encrypt: vi.fn(() => 'enc-token'),
}))

const meta = vi.hoisted(() => ({
  verifyPhoneNumber: vi.fn(async () => ({ id: '111222333', display_phone_number: '+1 555 0100' })),
  listWabaPhoneNumbers: vi.fn(async () => [{ id: '111222333' }]),
  registerPhoneNumber: vi.fn(async () => ({ success: true })),
  subscribeWabaToApp: vi.fn(async () => ({ success: true })),
  getSubscribedApps: vi.fn(async () => []),
}))
vi.mock('@/lib/whatsapp/meta-api', () => meta)

import { DELETE, GET, POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function saveConfig(overrides: Record<string, unknown> = {}) {
  return POST(
    new Request('http://localhost/api/whatsapp/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone_number_id: '111222333',
        waba_id: '444555666',
        access_token: 'caller-supplied-token',
        pin: '123456',
        ...overrides,
      }),
    }),
  )
}

function metaCallCount() {
  return (
    meta.verifyPhoneNumber.mock.calls.length +
    meta.listWabaPhoneNumbers.mock.calls.length +
    meta.registerPhoneNumber.mock.calls.length +
    meta.subscribeWabaToApp.mock.calls.length +
    meta.getSubscribedApps.mock.calls.length
  )
}

beforeEach(() => {
  __resetRateLimitForTests()
  callerRole = 'admin'
  signedIn = true
  storedConfig = null
  callerAccountId = 'acct-1'
  claimedByOtherAccount = null
  userReads = []
  configInserts.length = 0
  configUpdates.length = 0
  configDeletes = 0
  serviceRole.lookups = 0
  serviceRole.calls = []
  supabaseMock = makeSupabaseMock()
  for (const fn of Object.values(meta)) fn.mockClear()
})

describe('POST /api/whatsapp/config', () => {
  it.each(['viewer', 'agent'])('refuses the %s role before any Meta call', async (role) => {
    callerRole = role

    const res = await saveConfig()

    expect(res.status).toBe(403)
    expect(metaCallCount()).toBe(0)
    expect(serviceRole.lookups).toBe(0)
    expect(configInserts).toHaveLength(0)
    expect(configUpdates).toHaveLength(0)
  })

  it('answers 401 without a session and calls nothing', async () => {
    signedIn = false

    const res = await saveConfig()

    expect(res.status).toBe(401)
    expect(metaCallCount()).toBe(0)
    expect(serviceRole.lookups).toBe(0)
  })

  it.each(['admin', 'owner'])('lets the %s role verify, register, subscribe and save', async (role) => {
    callerRole = role

    const res = await saveConfig()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ success: true, saved: true, registered: true })
    expect(meta.verifyPhoneNumber).toHaveBeenCalledTimes(1)
    expect(meta.listWabaPhoneNumbers).toHaveBeenCalledTimes(1)
    expect(meta.registerPhoneNumber).toHaveBeenCalledTimes(1)
    expect(meta.subscribeWabaToApp).toHaveBeenCalledTimes(1)
    expect(configInserts).toHaveLength(1)
    expect(configInserts[0]).toMatchObject({ account_id: 'acct-1', user_id: 'user-1' })
  })
})

describe('POST /api/whatsapp/config registration state', () => {
  const REGISTERED_AT = '2026-01-01T00:00:00.000Z'

  it('clears registered_at when the phone number changes and no PIN is given', async () => {
    storedConfig = { ...STORED_CONFIG, registered_at: REGISTERED_AT }
    meta.verifyPhoneNumber.mockResolvedValueOnce({
      id: '999888777',
      display_phone_number: '+1 555 0199',
    })
    meta.listWabaPhoneNumbers.mockResolvedValueOnce([{ id: '999888777' }])

    const res = await saveConfig({ phone_number_id: '999888777', pin: undefined })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({
      success: true,
      saved: true,
      registered: false,
      registration_skipped: true,
    })
    expect(meta.registerPhoneNumber).not.toHaveBeenCalled()
    expect(configUpdates).toHaveLength(1)
    expect(configUpdates[0]).toMatchObject({
      phone_number_id: '999888777',
      registered_at: null,
    })
  })

  it('keeps registered_at when the same registered number is saved without a PIN', async () => {
    storedConfig = { ...STORED_CONFIG, registered_at: REGISTERED_AT }

    const res = await saveConfig({ pin: undefined })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ success: true, registered: true, registration_skipped: false })
    expect(meta.registerPhoneNumber).not.toHaveBeenCalled()
    expect(configUpdates[0]).toMatchObject({ registered_at: REGISTERED_AT })
  })
})

describe('DELETE /api/whatsapp/config', () => {
  it.each(['viewer', 'agent'])('refuses the %s role and deletes nothing', async (role) => {
    callerRole = role
    storedConfig = STORED_CONFIG

    const res = await DELETE()

    expect(res.status).toBe(403)
    expect(configDeletes).toBe(0)
  })

  it('lets an admin reset the configuration', async () => {
    storedConfig = STORED_CONFIG

    const res = await DELETE()

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
    expect(configDeletes).toBe(1)
  })
})

describe('GET /api/whatsapp/config', () => {
  it('stays readable for a viewer and never returns the token', async () => {
    callerRole = 'viewer'
    storedConfig = STORED_CONFIG

    const res = await GET()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.connected).toBe(true)
    expect(JSON.stringify(body)).not.toContain('plaintext-token')
    expect(JSON.stringify(body)).not.toContain('enc-token')
  })
})

// ---- service-role config reads (migration 063) ----------------------------

describe('GET /api/whatsapp/config: stored-token read via the service role', () => {
  it('reads the account\'s own row with exactly the columns it needs', async () => {
    storedConfig = STORED_CONFIG

    await GET()

    expect(serviceRole.calls).toEqual([
      {
        table: 'whatsapp_config',
        columns: 'phone_number_id, waba_id, access_token, status',
        eq: [['account_id', 'acct-1']],
        neq: [],
      },
    ])
  })

  it('takes the account from the caller\'s profile', async () => {
    storedConfig = STORED_CONFIG
    callerAccountId = 'acct-2'

    await GET()

    expect(serviceRole.calls).toHaveLength(1)
    expect(serviceRole.calls[0].eq).toEqual([['account_id', 'acct-2']])
  })

  it('never reads whatsapp_config through the signed-in client', async () => {
    storedConfig = STORED_CONFIG

    await GET()

    expect(userReads).toContain('profiles')
    expect(userReads).not.toContain('whatsapp_config')
  })

  it('verifies with Meta using the decrypted token', async () => {
    storedConfig = STORED_CONFIG

    await GET()

    expect(meta.verifyPhoneNumber).toHaveBeenCalledWith({
      phoneNumberId: '111222333',
      accessToken: 'plaintext-token',
    })
  })

  it('reports "not connected" without calling Meta when the account has no config', async () => {
    storedConfig = null

    const res = await GET()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ connected: false, reason: 'no_config' })
    expect(meta.verifyPhoneNumber).not.toHaveBeenCalled()
  })

  it('answers 401 for an unauthenticated caller without touching the service role', async () => {
    signedIn = false
    storedConfig = STORED_CONFIG

    const res = await GET()

    expect(res.status).toBe(401)
    expect(serviceRole.lookups).toBe(0)
    expect(meta.verifyPhoneNumber).not.toHaveBeenCalled()
  })
})

describe('POST /api/whatsapp/config: service-role reads', () => {
  it('makes exactly two service-role reads: the number-claim check, then the account\'s own row', async () => {
    const res = await saveConfig()

    expect(res.status).toBe(200)
    expect(serviceRole.calls).toEqual([
      {
        // Is this number already held by ANOTHER account? (cross-account by design)
        table: 'whatsapp_config',
        columns: 'account_id',
        eq: [['phone_number_id', '111222333']],
        neq: [['account_id', 'acct-1']],
      },
      {
        // The account's own row: needed for the stored verify token.
        table: 'whatsapp_config',
        columns: 'id, registered_at, phone_number_id, verify_token',
        eq: [['account_id', 'acct-1']],
        neq: [],
      },
    ])
  })

  it('scopes both reads and the write to the caller\'s account', async () => {
    callerAccountId = 'acct-2'

    await saveConfig()

    expect(serviceRole.calls[0].neq).toEqual([['account_id', 'acct-2']])
    expect(serviceRole.calls[1].eq).toEqual([['account_id', 'acct-2']])
    expect(configInserts[0]).toMatchObject({ account_id: 'acct-2' })
  })

  it('never reads whatsapp_config through the signed-in client, though the write still uses it', async () => {
    await saveConfig()

    expect(userReads).not.toContain('whatsapp_config')
    expect(configInserts).toHaveLength(1)
  })

  it('keeps the stored verify token when the form leaves it blank', async () => {
    storedConfig = { ...STORED_CONFIG, verify_token: 'enc-existing-verify' }

    await saveConfig({ pin: undefined })

    expect(configUpdates).toHaveLength(1)
    expect(configUpdates[0]).toMatchObject({ verify_token: 'enc-existing-verify' })
  })

  it('refuses with 409 when another account already holds the number, reading nothing further', async () => {
    claimedByOtherAccount = { account_id: 'acct-other' }

    const res = await saveConfig()

    expect(res.status).toBe(409)
    expect(serviceRole.calls).toHaveLength(1)
    expect(metaCallCount()).toBe(0)
    expect(configInserts).toHaveLength(0)
    expect(configUpdates).toHaveLength(0)
  })
})
