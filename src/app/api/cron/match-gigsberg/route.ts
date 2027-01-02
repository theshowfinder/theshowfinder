import { NextResponse } from 'next/server'
import { withJobRun } from '@/lib/jobRuns'
import { sellerMatchResponse } from '@/lib/sellerMatchResponse'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

// Gigsberg listings onto our pages (src/lib/sellerJobs.ts). ?dry=1 reports without writing, whatever the switch says.
async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return sellerMatchResponse('gigsberg', new URL(request.url).searchParams.get('dry') === '1')
}

export const GET = withJobRun('match-gigsberg', handleGet)
