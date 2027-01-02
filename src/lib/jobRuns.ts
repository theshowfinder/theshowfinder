// Records every authorised cron run (start, finish, outcome, summary) in job_runs so the
// health panel and alerts can tell "ran" from "worked". Recording is best-effort: a failure
// to write history never changes what the job itself does.
import { createAdminClient } from '@/lib/supabase/admin'

import { PARTLY } from '@/lib/jobHealth'

const MAX_SUMMARY_CHARS = 4000

type Admin = ReturnType<typeof createAdminClient>

function compactSummary(body: unknown): unknown {
  try {
    const text = JSON.stringify(body)
    if (text.length <= MAX_SUMMARY_CHARS) return body
    // Too long: keep every count and short value, cut lists (samples) down first, so the numbers are never lost
    // (23 Dec 2026: the facts check's counts vanished behind {truncated: true}).
    if (!body || typeof body !== 'object') return { truncated: true }
    const out: Record<string, unknown> = { truncated: true }
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (Array.isArray(v)) out[k] = v.slice(0, 5)
      else if (v && typeof v === 'object') { const t = JSON.stringify(v); out[k] = t.length <= 1500 ? v : t.slice(0, 1500) }
      else out[k] = typeof v === 'string' && v.length > 300 ? v.slice(0, 300) : v
    }
    if (JSON.stringify(out).length > MAX_SUMMARY_CHARS) for (const [k, v] of Object.entries(out)) if (Array.isArray(v)) out[k] = (v as unknown[]).slice(0, 1)
    return out
  } catch {
    return null
  }
}

export function withJobRun<A extends unknown[]>(job: string, handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    const request = args[0] as Request | undefined
    const secret = process.env.CRON_SECRET
    const authorised = !!secret && request?.headers?.get('authorization') === `Bearer ${secret}`
    if (!authorised) return handler(...args)   // the handler returns its own 401; not a run

    let db: Admin | null = null
    let runId: number | null = null
    try {
      db = createAdminClient()
      const { data } = await db.from('job_runs').insert({ job, status: 'running' }).select('id').single() as unknown as { data: { id: number } | null }
      runId = data?.id ?? null
    } catch (e) {
      console.error(`[job_runs] could not start record for ${job}:`, e instanceof Error ? e.message : e)
    }

    const finish = async (patch: { status: 'ok' | 'error'; http_status?: number; summary?: unknown; error?: string | null }) => {
      if (!db || runId == null) return
      try {
        await db.from('job_runs').update({ ...patch, finished_at: new Date().toISOString() }).eq('id', runId)
      } catch (e) {
        console.error(`[job_runs] could not finish record for ${job}:`, e instanceof Error ? e.message : e)
      }
    }

    try {
      const response = await handler(...args)
      let body: unknown = null
      try { body = await response.clone().json() } catch { /* non-JSON response */ }
      const failed = response.status >= 400 || (body as { success?: boolean } | null)?.success === false
      await finish({
        status: failed ? 'error' : 'ok',
        http_status: response.status,
        summary: compactSummary(body),
        // The table knows only ok and error; the words say which kind it was (and summary.partial).
        error: failed ? `${(body as { partial?: boolean } | null)?.partial ? PARTLY : ''}${String((body as { error?: unknown } | null)?.error ?? `HTTP ${response.status}`)}`.slice(0, 500) : null,
      })
      return response
    } catch (e) {
      await finish({ status: 'error', error: (e instanceof Error ? e.message : String(e)).slice(0, 500) })
      throw e
    }
  }
}
