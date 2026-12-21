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
