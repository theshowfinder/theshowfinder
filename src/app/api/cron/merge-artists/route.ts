import { NextResponse } from 'next/server'
import { runArtistDedupe } from '@/lib/artistMerge'
import { withJobRun } from '@/lib/jobRuns'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

// One act, one artist record (src/lib/artistDedupe.ts), nightly after the imports. ?dry=1 reports without changing
// anything; ?limit=N merges at most N (the first run works through ~1,400 records in batches).
async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const url = new URL(request.url)
    const limit = Number(url.searchParams.get('limit')) || 250
    return NextResponse.json({ success: true, ...(await runArtistDedupe({ dryRun: url.searchParams.get('dry') === '1', limit })) })
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 })
  }
}

export const GET = withJobRun('merge-artists', handleGet)
