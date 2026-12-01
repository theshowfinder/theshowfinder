import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Views and ticket-link clicks on organisers' own listings (src/components/OrganiserEventStats.tsx), for the
// "your event got X views" email. Bots are not counted; the database only counts organiser listings.
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|monitor|curl|wget|python/i

export async function POST(request: Request) {
  if (BOT.test(request.headers.get('user-agent') ?? '')) return new NextResponse(null, { status: 204 })
  const body = await request.json().catch(() => null) as { e?: string; k?: string } | null
  if (!body?.e || !/^[0-9a-f-]{36}$/i.test(body.e) || (body.k !== 'view' && body.k !== 'click')) return new NextResponse(null, { status: 204 })
  const db = createAdminClient() as any // eslint-disable-line @typescript-eslint/no-explicit-any
  const { error } = await db.rpc('bump_event_stat', { p_event: body.e, p_kind: body.k })
  if (error) console.error('[event-stats] bump failed', error.message)
  return new NextResponse(null, { status: 204 })
}
