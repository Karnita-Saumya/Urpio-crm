import { beforeEach, describe, expect, it, vi } from 'vitest'

// What the service-role client serves for whatsapp_config (null = no row).
let storedConfig: Record<string, unknown> | null = null
const getPhoneNumberHealth = vi.fn()

// The caller `getCurrentAccount` resolves, or why it refuses.
let callerAccountId = 'acct-1'
let authFailure: 'unauthorized' | 'forbidden' | null = null

// Every service-role query, and how many times the admin client was requested.
let adminCalls: { table: string; columns: string; eq: [string, unknown][] }[] = []
let adminInvocations = 0
// Tables the signed-in (RLS) client was asked about.
let userTables: string[] = []

vi.mock('@/lib/auth/account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/account')>('@/lib/auth/account')
  return {
    ...actual,
    getCurrentAccount: vi.fn(async () => {
      if (authFailure === 'unauthorized') throw new actual.UnauthorizedError()
      if (authFailure === 'forbidden') throw new actual.ForbiddenError()
      return {
        userId: 'user-1',
        accountId: callerAccountId,
        role: 'viewer',
        account: { id: callerAccountId, name: 'Acme' },
        // The signed-in client. Migration 063 revokes client reads of the
        // stored token, so it gets "permission denied" for whatsapp_config.
        // If the route ever went back to it, every case below would report
        // "disconnected" or fail.
        supabase: {
          from: (table: string) => {
            userTables.push(table)
            const b: Record<string, unknown> = {}
            b.select = () => b
            b.eq = () => b
            b.maybeSingle = async () => ({
              data: null,
              error: { message: 'permission denied for table whatsapp_config' },
            })
            return b
          },
        },
      }
    }),
  }
})

// The service-role client: records exactly what the route asks it for.
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => {
    adminInvocations += 1
    return {
      from(table: string) {
        const call = { table, columns: '', eq: [] as [string, unknown][] }
        adminCalls.push(call)
        const chain: Record<string, unknown> = {}
        chain.select = (columns: string) => {
          call.columns = columns
          return chain
        }
        chain.eq = (column: string, value: unknown) => {
          call.eq.push([column, value])
          return chain
        }
        chain.maybeSingle = async () => ({ data: storedConfig, error: null })
        return chain
      },
    }
  },
}))

vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (v: string) => `plain:${v}` }))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  getPhoneNumberHealth: (args: unknown) => getPhoneNumberHealth(args),
}))

import { GET } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

beforeEach(() => {
  __resetRateLimitForTests()
  storedConfig = null
  callerAccountId = 'acct-1'
  authFailure = null
  adminCalls = []
  adminInvocations = 0
  userTables = []
  getPhoneNumberHealth.mockReset()
})

describe('GET /api/whatsapp/health', () => {
  it('reports disconnected without calling Meta when no number is connected', async () => {
    const res = await GET()
    expect(await res.json()).toMatchObject({ state: 'disconnected', quality: 'UNKNOWN', limit: null })
    expect(getPhoneNumberHealth).not.toHaveBeenCalled()
  })

  it('returns the quality rating and messaging limit from Meta', async () => {
    storedConfig = { phone_number_id: 'pn-1', access_token: 'enc', status: 'connected' }
    getPhoneNumberHealth.mockResolvedValue({
      id: 'pn-1',
      display_phone_number: '+44 7700 900123',
      quality_rating: 'GREEN',
      whatsapp_business_manager_messaging_limit: 'TIER_2K',
    })
    const res = await GET()
    expect(getPhoneNumberHealth).toHaveBeenCalledWith({ phoneNumberId: 'pn-1', accessToken: 'plain:enc' })
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=300')
    expect(await res.json()).toEqual({
      state: 'connected',
      displayPhoneNumber: '+44 7700 900123',
      quality: 'GREEN',
      limit: { kind: 'tier', perDay: 2000 },
    })
  })

  it('degrades to unavailable when Meta rejects the lookup', async () => {
    storedConfig = { phone_number_id: 'pn-1', access_token: 'enc', status: 'connected' }
    getPhoneNumberHealth.mockRejectedValue(new Error('expired token'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ state: 'unavailable' })
  })
})

// ---- service-role config read (migration 063) -----------------------------

describe('GET /api/whatsapp/health: stored-token read via the service role', () => {
  const CONNECTED = { phone_number_id: 'pn-1', access_token: 'enc', status: 'connected' }

  it('reads only the three columns it needs, scoped to the caller\'s account', async () => {
    storedConfig = CONNECTED
    getPhoneNumberHealth.mockResolvedValue({ id: 'pn-1' })

    await GET()

    expect(adminCalls).toEqual([
      {
        table: 'whatsapp_config',
        columns: 'phone_number_id, access_token, status',
        eq: [['account_id', 'acct-1']],
      },
    ])
  })

  it('takes the account from the resolved caller, not from anything else', async () => {
    callerAccountId = 'acct-2'

    await GET()

    expect(adminCalls).toHaveLength(1)
    expect(adminCalls[0].eq).toEqual([['account_id', 'acct-2']])
  })

  it('never asks the signed-in (RLS) client for whatsapp_config', async () => {
    storedConfig = CONNECTED
    getPhoneNumberHealth.mockResolvedValue({ id: 'pn-1' })

    await GET()

    expect(userTables).toEqual([])
  })

  it('hands the decrypted token to Meta and never returns it', async () => {
    storedConfig = CONNECTED
    getPhoneNumberHealth.mockResolvedValue({ id: 'pn-1', quality_rating: 'GREEN' })

    const res = await GET()
    const text = JSON.stringify(await res.json())

    expect(getPhoneNumberHealth).toHaveBeenCalledWith({ phoneNumberId: 'pn-1', accessToken: 'plain:enc' })
    expect(text).not.toContain('plain:enc')
    expect(text).not.toContain('access_token')
  })

  it('reports disconnected without calling Meta when the number is not connected', async () => {
    storedConfig = { ...CONNECTED, status: 'disconnected' }

    const res = await GET()

    expect(await res.json()).toMatchObject({ state: 'disconnected' })
    expect(getPhoneNumberHealth).not.toHaveBeenCalled()
  })

  it('reports disconnected without calling Meta when the config has no phone number id', async () => {
    storedConfig = { ...CONNECTED, phone_number_id: null }

    const res = await GET()

    expect(await res.json()).toMatchObject({ state: 'disconnected' })
    expect(getPhoneNumberHealth).not.toHaveBeenCalled()
  })
})

describe('GET /api/whatsapp/health: the admin client is never reached without authorization', () => {
  it('answers 401 for an unauthenticated caller', async () => {
    authFailure = 'unauthorized'

    const res = await GET()

    expect(res.status).toBe(401)
    expect(adminInvocations).toBe(0)
    expect(adminCalls).toEqual([])
    expect(getPhoneNumberHealth).not.toHaveBeenCalled()
  })

  it('answers 403 for a user with no linked account', async () => {
    authFailure = 'forbidden'

    const res = await GET()

    expect(res.status).toBe(403)
    expect(adminInvocations).toBe(0)
    expect(adminCalls).toEqual([])
    expect(getPhoneNumberHealth).not.toHaveBeenCalled()
  })

  it('answers 429 once the per-user budget is spent, without reading the secret', async () => {
    for (let i = 0; i < 30; i++) {
      const ok = await GET()
      expect(ok.status).toBe(200)
    }
    adminCalls = []
    adminInvocations = 0

    const limited = await GET()

    expect(limited.status).toBe(429)
    expect(adminInvocations).toBe(0)
  })
})
