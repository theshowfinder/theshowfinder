import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { withJobRun } from '@/lib/jobRuns'
import { sellerMatchResponse } from '@/lib/sellerMatchResponse'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

// See Tickets listings onto our pages (src/lib/sellerJobs.ts). ?dry=1 reports without writing, whatever the switch says.
async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return sellerMatchResponse('see_tickets', new URL(request.url).searchParams.get('dry') === '1')
}

// The admin "Match See Tickets" button.
export async function POST() {
  try { await requireAdmin() } catch { return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 }) }
  return sellerMatchResponse('see_tickets')
}

export const GET = withJobRun('match-see-tickets', handleGet)
