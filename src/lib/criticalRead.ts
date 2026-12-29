import { createPublicClient } from '@/lib/supabase/public'
import { createAdminClient } from '@/lib/supabase/admin'
import { createLookupGuard, DbUnavailableError, throwIfDbFailure, type LookupGuard } from '@/lib/dbResult'

/**
 * Public reads whose answer decides whether a page exists, is indexed, or looks empty.
 *
 * Runs `run` with a database client that is watched: if any lookup inside it fails (after retries), even one a helper
 * turned into an empty list, this throws instead of returning. Next.js then keeps serving the last good copy of the
 * page, or answers 500 when there is none; neither is cached, so the page is right again as soon as the database is.
 * A lookup that simply finds nothing is a normal answer, so genuine 404 and noindex rules work as before.
 *
 * The client library itself raises "several rows" for .maybeSingle(), after a successful reply the watcher cannot
 * fault. That is caught here when `run` returns the query's result; code that reads `data` inside `run` must call
 * throwIfDbFailure on the error.
 *
 * Not for decoration (local partners, news strips): those may quietly be missing.
 */
export function criticalRead<T>(label: string, run: (db: ReturnType<typeof createPublicClient>) => PromiseLike<T>): Promise<T> {
  return watched(label, guard => run(createPublicClient(guard)))
}

/** The same with the server-only client, for tables visitors can't read (organisers). */
export function criticalAdminRead<T>(label: string, run: (db: ReturnType<typeof createAdminClient>) => PromiseLike<T>): Promise<T> {
  return watched(label, guard => run(createAdminClient(guard)))
}

async function watched<T>(label: string, run: (guard: LookupGuard) => PromiseLike<T>): Promise<T> {
  const guard = createLookupGuard()
  try {
    const result = await run(guard)
    if (!guard.failure()) {
      const error = (result as { error?: Parameters<typeof throwIfDbFailure>[0] } | null)?.error
      throwIfDbFailure(error, label)
      return result
    }
  } catch (err) {
    if (!guard.failure()) throw err
  }
  throw new DbUnavailableError(label, guard.failure() ?? 'unknown error')
}
