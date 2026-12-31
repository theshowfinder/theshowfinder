import { NextResponse } from 'next/server'
import { importSpektrixVenues } from '@/lib/spektrixImport'
import { withJobRun } from '@/lib/jobRuns'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

// Venue-run shows from Spektrix theatres (src/lib/spektrixVenues.ts). ?dry=1 reports without writing.
async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const url = new URL(request.url)
  try {
    const result = await importSpektrixVenues({ dry: url.searchParams.get('dry') === '1', client: url.searchParams.get('client') ?? undefined })
    const success = result.venues.every(v => v.ok)
    // Counts first so the job history keeps them; the not-listed reasons follow.
    return NextResponse.json({
      success,
      written: result.venues.reduce((n, v) => n + v.written, 0),
      alreadyListed: result.venues.reduce((n, v) => n + v.alreadyListed, 0),
      // What was not read or not written, by theatre. A run with any is recorded as an error, never as "ok".
      ...(success ? {} : { error: result.venues.filter(v => !v.ok).map(v => `${v.client}: ${v.error ?? `${v.readFailures.length} shows not read, ${v.writeFailures.length} not written, ${v.notAttempted} left for next run`}`).join('; ') }),
      heldOff: result.venues.reduce((n, v) => n + v.onAtSourceButHeldOff.length, 0),
      needsReview: result.venues.reduce((n, v) => n + v.needsReview.length + v.sellerConflicts.length, 0),
      notOnSource: result.venues.reduce((n, v) => n + v.notOnSource.length, 0),
      notListed: result.venues.reduce((n, v) => n + v.notListed.length, 0),
      venues: result.venues,
    }, { status: success ? 200 : 500 })
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 })
  }
}

// A report-only run is not a run of the job: it leaves no trace in the job history either.
const run = withJobRun('sync-venue-spektrix', handleGet)
export const GET = (request: Request) => new URL(request.url).searchParams.get('dry') === '1' ? handleGet(request) : run(request)
