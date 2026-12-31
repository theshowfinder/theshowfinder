import { NextResponse } from 'next/server'
import { syncCouncilEvents } from '@/lib/councilEvents'
import { withJobRun } from '@/lib/jobRuns'

export const maxDuration = 300
export const dynamic     = 'force-dynamic'

async function handleGet(request: Request) {
  // Auth: Vercel Cron sends Authorization: Bearer <CRON_SECRET>
  // Fail closed if the secret is missing in any environment.
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const started = new Date().toISOString()
  console.log(`[sync] Starting council events sync at ${started}`)

  try {
    // 50 local sources and each run only gets through a few, so it runs every 2 hours with a 4.5-minute budget,
    // at most a third of it per source: every source is refreshed about once a day.
    const result = await syncCouncilEvents({ budgetMs: 270_000 })
    const writeErrors = result.sources.reduce((n, s) => n + (s.writeErrors ?? 0), 0)
    return NextResponse.json({
      // One site that is down must not mark the job as broken; writes that failed, or nothing read at all, do.
      success: !writeErrors && (result.sources.length === 0 || result.sources.some(s => s.outcome !== 'failed')),
      ...(writeErrors ? { error: `${writeErrors} writes failed` } : {}),
      outcomes: { ok: result.sources.filter(s => s.outcome === 'ok').length, partial: result.sources.filter(s => s.outcome === 'partial').length, failed: result.sources.filter(s => s.outcome === 'failed').length },
      started,
      finished: new Date().toISOString(),
      ...result,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[sync] Fatal error:', message)
    return NextResponse.json(
      { success: false, error: message, started },
      { status: 500 }
    )
  }
}

export const GET = withJobRun('sync-council-events', handleGet)
