import { NextResponse } from 'next/server'
import { syncSeeTicketsCatalogue } from '@/lib/seeTicketsCatalogue'
import { withJobRun } from '@/lib/jobRuns'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const result = await syncSeeTicketsCatalogue()
    const ok = result.errors === 0
    return NextResponse.json({ success: ok, ...(ok ? {} : { ...(result.errors < result.eligible ? { partial: true } : {}), error: `${result.errors} feed rows not written` }), finished: new Date().toISOString(), ...result, matching: { queued: true } })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[sync] See Tickets catalogue failed:', message)
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}

export const GET = withJobRun('sync-see-tickets', handleGet)
