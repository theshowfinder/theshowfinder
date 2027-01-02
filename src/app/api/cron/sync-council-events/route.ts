import { NextResponse } from 'next/server'
import { hadFailures, syncCouncilEvents } from '@/lib/councilEvents'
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
    // ?dry=1 reports what a run would write and writes nothing; key, city and pages narrow it.
    const url = new URL(request.url), pages = Number(url.searchParams.get('pages')) || undefined
    const result = await syncCouncilEvents({ budgetMs: 270_000, dry: url.searchParams.get('dry') === '1', key: url.searchParams.get('key') ?? undefined, city: url.searchParams.get('city') ?? undefined, maxPages: pages })
    // Sites left for the next turn are normal (`note` says how many). Anything a site attempted and did not manage is not:
    // the run is then recorded as an error that names the sites.
    const bad = result.sources.filter(hadFailures)
    return NextResponse.json({
      success: bad.length === 0,
      outcome: bad.length ? (bad.every(s => s.outcome === 'failed') && bad.length === result.sources.length ? 'failed' : 'partial') : result.sources.some(s => s.outcome !== 'ok') ? 'partial' : 'ok',
      ...(bad.length ? { error: bad.map(s => `${s.key}: ${(s.incomplete ?? []).join(', ')}`).join('; ').slice(0, 480) } : {}),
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

// A report-only run is not a run of the job: it leaves no trace in the job history either.
const run = withJobRun('sync-council-events', handleGet)
export const GET = (request: Request) => new URL(request.url).searchParams.get('dry') === '1' ? handleGet(request) : run(request)
