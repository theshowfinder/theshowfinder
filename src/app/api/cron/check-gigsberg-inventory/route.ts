import { NextResponse } from 'next/server'
import { refreshPage } from '@/lib/refreshPage'
import { checkGigsbergInventoryBatch } from '@/lib/gigsbergInventory'
import { withJobRun } from '@/lib/jobRuns'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const limitParam = Number(new URL(request.url).searchParams.get('limit'))
    const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 400) : 150
    const result = await checkGigsbergInventoryBatch({ limit })
    refreshPage('/gigsberg')
    refreshPage('/')
    // A few checks that time out are normal; a run that mostly could not ask has not done its job.
    const why = result.writeErrors ? `${result.writeErrors} results not written` : result.failed > result.checked / 2 ? `${result.failed} of ${result.checked} checks failed` : null
    return NextResponse.json({ success: !why, ...(why ? { error: why } : {}), ...result })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}

export const GET = withJobRun('check-gigsberg-inventory', handleGet)
