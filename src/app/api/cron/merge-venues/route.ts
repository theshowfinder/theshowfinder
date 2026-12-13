import { NextResponse } from 'next/server'
import { runVenueDedupe } from '@/lib/venueMerge'
import { withJobRun } from '@/lib/jobRuns'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

// One building, one venue record (src/lib/venueDedupe.ts). Runs before merge-duplicates so shows split across two
// records of one venue end up on one record and can be folded together. ?dry=1 reports without changing anything.
async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const dryRun = new URL(request.url).searchParams.get('dry') === '1'
    return NextResponse.json({ success: true, ...(await runVenueDedupe({ dryRun })) })
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 })
  }
}

export const GET = withJobRun('merge-venues', handleGet)
