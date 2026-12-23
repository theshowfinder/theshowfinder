import { NextResponse } from 'next/server'
import { fillEventPhotos } from '@/lib/eventPhotos'
import { withJobRun } from '@/lib/jobRuns'

export const maxDuration = 300   // 23 Dec 2026: now also ~7,600 placeholder-image shows, not only ~600 stock photos
export const dynamic = 'force-dynamic'

// Daily after the Ticketmaster import: real photos for shows that only have Ticketmaster's stock category picture
// (src/lib/eventPhotos.ts). ?dry=1 reports what it would change.
async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    return NextResponse.json({ success: true, ...(await fillEventPhotos({ dryRun: new URL(request.url).searchParams.get('dry') === '1' })) })
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 })
  }
}

export const GET = withJobRun('fill-event-photos', handleGet)
