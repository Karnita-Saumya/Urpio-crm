import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  accountId: 'acc-1' as string | null,
  downloadContentType: 'image/jpeg',
  metaMimeType: 'image/jpeg',
  rateLimitOk: true,
  // What the service-role config read returns (null = no config row).
  adminConfig: { access_token: 'enc-token' } as { access_token: string } | null,
  // Every service-role query the route made, and how many times it asked
  // for the admin client at all.
  adminCalls: [] as { table: string; columns: string; eq: [string, unknown][] }[],
  adminInvocations: 0,
  // Tables the signed-in (RLS) client was asked about.
  userTables: [] as string[],
  // The access token the route handed to Meta.
  metaToken: null as string | null,
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) =>
      new Response(JSON.stringify(body), {
        status: init?.status ?? 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  },
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: h.user }, error: null }),
    },
    from(table: string) {
      h.userTables.push(table)
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({
          data: table === 'profiles' && h.accountId ? { account_id: h.accountId } : null,
        }),
        // Migration 063 revokes client reads of the stored token, so a
        // signed-in client gets "permission denied" for whatsapp_config.
        // If the route ever went back to this client it would 400 here.
        single: async () => ({
          data: null,
          error: { message: 'permission denied for table whatsapp_config' },
        }),
      }
      return chain
    },
  }),
}))

// The service-role client: records exactly what the route asks it for.
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => {
    h.adminInvocations += 1
    return {
      from(table: string) {
        const call = { table, columns: '', eq: [] as [string, unknown][] }
        h.adminCalls.push(call)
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
            h.adminConfig
              ? { data: h.adminConfig, error: null }
              : { data: null, error: { message: 'no rows' } },
        }
        return chain
      },
    }
  },
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (value: string) => `plain-${value}`,
}))

vi.mock('@/lib/rate-limit', () => ({
  RATE_LIMITS: { whatsappMedia: { limit: 240, windowMs: 60_000 } },
  checkRateLimit: () => ({ success: h.rateLimitOk }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
}))

vi.mock('@/lib/whatsapp/meta-api', () => ({
  getMediaUrl: async ({ accessToken }: { accessToken: string }) => {
    h.metaToken = accessToken
    return {
      url: 'https://lookaside.example/media',
      mimeType: h.metaMimeType,
      fileSize: 3,
    }
  },
  downloadMedia: async () => ({
    buffer: Buffer.from('abc'),
    contentType: h.downloadContentType,
  }),
}))

import { GET } from './route'

function call(mediaId = '1234567890') {
  return GET(new Request(`http://localhost/api/whatsapp/media/${mediaId}`), {
    params: Promise.resolve({ mediaId }),
  })
}

beforeEach(() => {
  h.user = { id: 'user-1' }
  h.accountId = 'acc-1'
  h.downloadContentType = 'image/jpeg'
  h.metaMimeType = 'image/jpeg'
  h.rateLimitOk = true
  h.adminConfig = { access_token: 'enc-token' }
  h.adminCalls = []
  h.adminInvocations = 0
  h.userTables = []
  h.metaToken = null
})

describe('GET /api/whatsapp/media/[mediaId]', () => {
  it('serves an image inline with the hardening headers', async () => {
    const res = await call()
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('content-disposition')).toBe('inline')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(await res.text()).toBe('abc')
  })

  it('forces a customer-sent HTML document to download', async () => {
    h.downloadContentType = 'text/html; charset=utf-8'
    h.metaMimeType = 'text/html'
    const res = await call()
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toBe('attachment')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
  })

  it('forces an SVG image to download', async () => {
    h.downloadContentType = 'image/svg+xml'
    const res = await call()
    expect(res.headers.get('content-disposition')).toBe('attachment')
  })

  it('names a PDF download after the media id', async () => {
    h.downloadContentType = 'application/pdf'
    const res = await call('42')
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="42.pdf"')
  })

  it('never lets a shared cache store the response', async () => {
    const res = await call()
    const cacheControl = res.headers.get('cache-control') ?? ''
    expect(cacheControl).toBe('private, max-age=86400')
    expect(cacheControl).not.toContain('public')
  })

  it('rejects an unauthenticated caller before touching Meta', async () => {
    h.user = null
    const res = await call()
    expect(res.status).toBe(401)
  })

  it('rejects a caller with no linked account', async () => {
    h.accountId = null
    const res = await call()
    expect(res.status).toBe(403)
  })

  // ---- service-role config read (migration 063) -------------------------

  describe('stored-token read via the service role', () => {
    it('reads only the access token, scoped to the caller\'s own account', async () => {
      const res = await call()
      expect(res.status).toBe(200)
      expect(h.adminCalls).toEqual([
        { table: 'whatsapp_config', columns: 'access_token', eq: [['account_id', 'acc-1']] },
      ])
    })

    it('takes the account from the caller\'s profile, so another account gets its own config', async () => {
      h.accountId = 'acc-2'
      await call()
      expect(h.adminCalls).toHaveLength(1)
      expect(h.adminCalls[0].eq).toEqual([['account_id', 'acc-2']])
    })

    it('never asks the signed-in (RLS) client for whatsapp_config', async () => {
      await call()
      expect(h.userTables).toEqual(['profiles'])
    })

    it('decrypts the stored token and hands it to Meta', async () => {
      await call()
      expect(h.metaToken).toBe('plain-enc-token')
    })

    it('answers 400 when the account has no WhatsApp config', async () => {
      h.adminConfig = null
      const res = await call()
      expect(res.status).toBe(400)
      expect(h.metaToken).toBeNull()
    })
  })

  describe('the admin client is never reached without authorization', () => {
    it('unauthenticated request', async () => {
      h.user = null
      const res = await call()
      expect(res.status).toBe(401)
      expect(h.adminInvocations).toBe(0)
      expect(h.adminCalls).toEqual([])
      expect(h.userTables).toEqual([])
    })

    it('rate-limited request', async () => {
      h.rateLimitOk = false
      const res = await call()
      expect(res.status).toBe(429)
      expect(h.adminInvocations).toBe(0)
    })

    it('authenticated user with no linked profile/account', async () => {
      h.accountId = null
      const res = await call()
      expect(res.status).toBe(403)
      expect(h.adminInvocations).toBe(0)
      expect(h.adminCalls).toEqual([])
      expect(h.metaToken).toBeNull()
    })
  })
})
