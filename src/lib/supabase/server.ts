import { createServerClient } from '@supabase/ssr'
import { cookies, headers } from 'next/headers'
import { createBearerClient, extractBearerToken } from './bearer'

/**
 * The server-side Supabase client for the current request.
 *
 * Two ways in, one identity:
 *   - Website: Supabase auth cookies (unchanged).
 *   - Mobile app: `Authorization: Bearer <access token>`. The token is
 *     validated server-side by `auth.getUser()` — see ./bearer.ts for
 *     the rules. A request that presents a Bearer header is never
 *     allowed to fall back to cookies.
 */
export async function createClient() {
  const bearer = extractBearerToken((await headers()).get('authorization'))
  if (bearer !== null) {
    return createBearerClient(bearer)
  }

  const cookieStore = await cookies()

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing sessions.
          }
        },
      },
    }
  )
}
