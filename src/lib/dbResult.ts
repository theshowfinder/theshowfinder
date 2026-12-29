// A database error is not "this page does not exist" (ChatGPT code review, 21 Dec 2026). Before this, a brief Supabase
// failure made real event/venue/artist pages answer 404 (Google drops a 404 page from the index) and made the sitemap
// quietly leave out a whole page of 1,000 events. Now a lookup is retried, and if the database still fails the error is
// thrown: Next.js then keeps serving the last good cached page (or answers 500, which Google retries) instead of
// telling Google the page is gone. Only PostgREST's "The result contains 0 rows" means the page really does not exist.
// Pure module for node --test.

export class DbUnavailableError extends Error {
  constructor(label: string, detail: string) {
    super(`[db] ${label}: ${detail}`)
    this.name = 'DbUnavailableError'
  }
}

type DbError = { code?: string | null; message?: string | null; details?: string | null } | null | undefined

// PostgREST uses one code for very different things (independent review and live replies, 29 Dec 2026), so the details decide:
//   406 PGRST116 "The result contains 0 rows" / "... 2 rows"      nothing found / the data is wrong
//   406 PGRST106 "Invalid schema"                                 a broken request
//   416 PGRST103 "An offset of 96 was requested, but there are only 46 rows."   past the last page
//   416 PGRST103 "Limit should be greater than or equal to zero." a broken request
// Anything not recognised is a failure: a 500 is tried again, a wrong 404 or empty page is not.

/** .single() found exactly zero rows: the page really does not exist. Several rows is a failure, not "no rows". */
export function isNoRows(error: DbError): boolean {
  return error?.code === 'PGRST116' && /\bcontains? 0 rows\b/i.test(error.details ?? '')
}

/** A list was asked for from beyond its last row (an old ?page=9 link): a normal, empty answer. */
export function isPastEnd(error: DbError): boolean {
  if (error?.code !== 'PGRST103') return false
  const m = /^An offset of (\d+) was requested, but there are only (\d+) rows\b/i.exec(error.details ?? '')
  return !!m && Number(m[1]) >= Number(m[2])
}

/** A real database failure: anything but a confirmed "nothing there". */
export function isDbFailure(error: DbError): boolean {
  return !!error && !isNoRows(error) && !isPastEnd(error)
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
/** Success, or a 406 / 416 whose body confirms "nothing there". Without a readable body it is a failure. */
function isAnswer(status: number, body: string | null): boolean {
  if (status >= 200 && status < 300) return true
  if (status !== 406 && status !== 416) return false
  try {
    const error = JSON.parse(body ?? '') as DbError
    return status === 406 ? isNoRows(error) : isPastEnd(error)
  } catch { return false }
}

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
          if (isAnswer(res.status, body)) return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers })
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
