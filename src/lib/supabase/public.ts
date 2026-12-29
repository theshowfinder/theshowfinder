import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types/database'
import type { LookupGuard } from '@/lib/dbResult'

// Cookie-free Supabase client for PUBLIC reads (anon key, no user session).
//
// Why this exists: the cookie-based client in ./server.ts calls cookies(),
// which opts every route that uses it into dynamic rendering. That silently
// disables `revalidate` — pages were being rebuilt from the database on every
// request and served with `cache-control: private, no-store`, so nothing was
// cached on Vercel's CDN. Public pages (home, events, artists, venues, cities,
// West End, news, on-sale, sitemap) only ever read publicly readable data,
// so they use this client and can be statically cached / ISR-revalidated.
//
// Do NOT use this for anything user-specific (favourites, profile, auth): use
// ./server.ts there. Row-level security still applies exactly as before — this
// is the same anon key the cookie client uses when nobody is signed in.
export function createPublicClient(guard?: LookupGuard) {   // guard: see src/lib/criticalRead.ts
  return createSupabaseClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch: guard ? guard.wrap(fetchWithTimeout) : fetchWithTimeout } },
  )
}

// A public read never waits more than 10 seconds (full audit, 23 Dec 2026: when the database pool was full during the
// nightly imports, page renders hung until Vercel's 5-minute limit, 39 times; to Googlebot that is a failed
// connection). With a limit the lookup fails fast, the page's own retry runs, and a cached page keeps being served.
const PUBLIC_READ_TIMEOUT_MS = 10_000
const fetchWithTimeout: typeof fetch = (input, init) => {
  const timeout = AbortSignal.timeout(PUBLIC_READ_TIMEOUT_MS)
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  return fetch(input, { ...init, signal })
}
