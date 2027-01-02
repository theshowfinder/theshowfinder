import { NextResponse } from 'next/server'
import { refreshPage, refreshSitemap } from '@/lib/refreshPage'
import { mergeDuplicatePages } from '@/lib/eventMerge'
import { withJobRun } from '@/lib/jobRuns'
import { PARTLY } from '@/lib/jobHealth'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

// One page per performance: joins pages that are certainly the same one and asks about the rest (src/lib/eventMerge.ts).
// Runs after the imports. Only reports until EVENT_MERGE is "live"; ?dry=1 always only reports.
async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const result = await mergeDuplicatePages({ dryRun: new URL(request.url).searchParams.get('dry') === '1', deadlineMs: Date.now() + 240_000 })
    if (result.merged) {
      refreshPage('/cities/[city]', 'page')
      refreshPage('/events')
      refreshPage('/')
      refreshSitemap()
    }
    const what = result.problems.slice(0, 3).join('; ')
    if (result.outcome === 'failed') return NextResponse.json({ success: false, error: what, ...result }, { status: 500 })
    return NextResponse.json({ success: true, ...(result.outcome === 'partial' ? { partial: true, error: PARTLY + what } : {}), ...result })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}

export const GET = withJobRun('merge-duplicates', handleGet)
