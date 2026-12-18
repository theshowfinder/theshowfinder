import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Views and ticket-link clicks on organisers' own listings (src/components/OrganiserEventStats.tsx), for the
// "your event got X views" email. Bots are not counted; the database only counts organiser listings.
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|monitor|curl|wget|python/i

export async function POST(request: Request) {
  if (BOT.test(request.headers.get('user-agent') ?? '')) return new NextResponse(null, { status: 204 })
  const body = await request.json().catch(() => null) as { e?: string; v?: string; k?: string } | null
  const uuid = (x: string | undefined) => !!x && /^[0-9a-f-]{36}$/i.test(x)
  const db = createAdminClient() as any // eslint-disable-line @typescript-eslint/no-explicit-any
  // Venue visitors (VenueViewBeacon, 18 Dec 2026): a show page (e) or a venue page (v), once per person per page a visit.
  if (body?.k === 'venue' && (uuid(body.e) || uuid(body.v))) {
    const { error } = await db.rpc('bump_venue_view', { p_event: uuid(body.e) ? body.e : null, p_venue: uuid(body.v) ? body.v : null })
    if (error) console.error('[event-stats] venue bump failed', error.message)
    return new NextResponse(null, { status: 204 })
  }
  if (!body?.e || !uuid(body.e) || (body.k !== 'view' && body.k !== 'click')) return new NextResponse(null, { status: 204 })
  const { error } = await db.rpc('bump_event_stat', { p_event: body.e, p_kind: body.k })
  if (error) console.error('[event-stats] bump failed', error.message)
  return new NextResponse(null, { status: 204 })
}
