// A database error is not "this page does not exist" (ChatGPT code review, 21 Dec 2026). Before this, a brief Supabase
// failure made real event/venue/artist pages answer 404 (Google drops a 404 page from the index) and made the sitemap
// quietly leave out a whole page of 1,000 events. Now a lookup is retried, and if the database still fails the error is
// thrown: Next.js then keeps serving the last good cached page (or answers 500, which Google retries) instead of
// telling Google the page is gone. Only PostgREST's "no rows" (PGRST116) means the page really does not exist.
// Pure module for node --test.

export class DbUnavailableError extends Error {
  constructor(label: string, detail: string) {
    super(`[db] ${label}: ${detail}`)
    this.name = 'DbUnavailableError'
  }
}

type DbError = { code?: string | null; message?: string | null } | null | undefined

/** PostgREST's ".single() found no row": the page really does not exist. */
export function isNoRows(error: DbError): boolean {
  return !!error && error.code === 'PGRST116'
}

/** A real database failure (anything but "no rows"). */
export function isDbFailure(error: DbError): boolean {
  return !!error && !isNoRows(error)
}

/** Throw when the result carries a real database failure; "no rows" and success pass through. */
export function throwIfDbFailure(error: DbError, label: string): void {
  if (isDbFailure(error)) throw new DbUnavailableError(label, error?.message || error?.code || 'unknown error')
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/**
 * Run a Supabase query, retrying a real failure (or a thrown network error) up to `tries` times with a short backoff.
 * Returns the result once it succeeds or says "no rows"; throws DbUnavailableError if every try failed.
 */
export async function withDbRetry<T extends { error: DbError }>(run: () => PromiseLike<T>, label: string, tries = 3, backoffMs = 250): Promise<T> {
  let last = 'unknown error'
  for (let i = 0; i < tries; i++) {
    try {
      const result = await run()
      if (!isDbFailure(result.error)) return result
      last = result.error?.message || result.error?.code || 'unknown error'
    } catch (err) {
      last = err instanceof Error ? err.message : String(err)
    }
    if (i < tries - 1) await sleep(backoffMs * (i + 1))
  }
  throw new DbUnavailableError(label, last)
}

// ── Watching a whole group of lookups ────────────────────────────────────────
// Many list helpers turn a failed query into an empty list, which is right for a decorative strip but wrong where the
// answer decides whether a page exists, is indexed or looks empty (BL-01, BL-02, 29 Dec 2026: such a page was cached
// for up to seven days). The guard sits under the database client, so it sees every failure, including one a helper
// swallowed; src/lib/criticalRead.ts then refuses to use the result.

type Fetch = typeof fetch
/** PostgREST's two "nothing there" answers: 406 = .single() found no row, 416 = a page past the end of the list. */
const isAnswer = (status: number) => (status >= 200 && status < 400) || status === 406 || status === 416

export interface LookupGuard {
  /** Wraps the client's fetch: retries like withDbRetry, then remembers the failure. */
  wrap: (base: Fetch) => Fetch
  /** What went wrong, or null when every lookup so far was answered. */
  failure: () => string | null
}

export function createLookupGuard(tries = 3, backoffMs = 250): LookupGuard {
  let failed: string | null = null
  // A plain 500 (not a thrown error): the client library retries thrown errors itself for another seven seconds.
  const refusal = () => new Response(JSON.stringify({ message: failed }), { status: 500, headers: { 'content-type': 'application/json' } })
  return {
    failure: () => failed,
    wrap: base => async (input, init) => {
      let last = 'unknown error'
      for (let i = 0; i < tries; i++) {
        if (failed) return refusal()   // one lookup already failed for good: don't keep asking a struggling database
        try {
          const res = await base(input, init)
          const noBody = init?.method === 'HEAD' || res.status === 204 || res.status === 304
          const body = noBody ? null : await res.text()   // read here, so a connection cut half-way is seen too
          if (isAnswer(res.status)) return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers })
          last = `HTTP ${res.status} ${(body ?? '').slice(0, 200)}`.trim()
          if (res.status < 500 && res.status !== 408 && res.status !== 429) break   // a refused query won't change
        } catch (err) {
          last = err instanceof Error ? err.message : String(err)
        }
        if (i < tries - 1) await sleep(backoffMs * (i + 1))
      }
      failed ??= last
      return refusal()
    },
  }
}
