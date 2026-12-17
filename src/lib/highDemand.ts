// "High demand: tickets on resale": big or new shows where Gigsberg or StubHub has tickets, confirmed sold-out
// shows first (scoring in highDemandScore.ts). Used by /hot-tickets and the homepage strip.
import { plausibleResaleFrom } from '@/lib/resalePrice'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { EventWithVenue } from './types/database'
import { LIVE_EVENT_STATUSES, dropDuplicateEvents } from './listedEvents'
import { fetchAllPages } from './pagedFetch'
import { mixEvents } from './eventMix'
import { rowToEventWithVenue } from './gigsbergEvents'
import { demandScore } from './highDemandScore'

type VenueJoin = { id: string; name: string; slug: string | null; city: string; postcode: string; capacity: number | null }
type Row = Record<string, unknown> & {
  id: string; title: string; status: string; category: string | null; source: string | null; start_date: string; onsale_date: string | null
  stubhub_url: string | null; stubhub_from: number | null; resale_from: number | null; gigsberg_inventory_status: string | null; gigsberg_affiliate_url: string | null
  gigsberg_highlighted: boolean | null; gigsberg_highlight_until: string | null; venue: VenueJoin | null
}

const cheapest = (...p: Array<number | null | undefined>) => { const v = p.filter((x): x is number => typeof x === 'number' && x > 0); return v.length ? Math.min(...v) : null }

export type DemandEvent = EventWithVenue & { demand_score: number; resale_from: number | null }

export async function fetchHighDemandEvents(supabase: SupabaseClient, { limit = 60, city }: { limit?: number; city?: string } = {}): Promise<DemandEvent[]> {
  const nowIso = new Date().toISOString()
  // city: one city's hot tickets (city pages, 17 Dec 2026), matched on the venue's city.
  const rows = await fetchAllPages<Row>((from, to) => {
    let q = supabase
      .from('events')
      .select(city ? '*, venue:venues!inner(id, name, slug, city, postcode, capacity)' : '*, venue:venues(id, name, slug, city, postcode, capacity)')
    if (city) q = q.ilike('venue.city', city)
    return q
    .gte('start_date', nowIso)
    .in('status', LIVE_EVENT_STATUSES)
    .is('merged_into', null)
    // Gigsberg counts only with a link to send people to (15 Dec 2026 audit: 38 pages kept the flag after a merge moved the link).
    .or('and(gigsberg_inventory_status.eq.available,gigsberg_affiliate_url.not.is.null),stubhub_url.not.is.null')
    .order('id')
    .range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>
  })

  const now = Date.now()
  const scored = rows.filter(r => r.venue).map(r => {
    const score = demandScore({
      title: r.title, status: r.status, category: r.category, source: r.source, start_date: r.start_date,
      onsale_date: r.onsale_date, capacity: r.venue?.capacity ?? null,
      gigsberg_available: r.gigsberg_inventory_status === 'available' && !!r.gigsberg_affiliate_url, stubhub: !!r.stubhub_url,
      gigsberg_highlighted: r.gigsberg_highlighted, gigsberg_highlight_until: r.gigsberg_highlight_until,
    }, now)
    return { ...rowToEventWithVenue(r), demand_score: score, resale_from: cheapest(r.gigsberg_inventory_status === 'available' && r.gigsberg_affiliate_url ? r.resale_from : null, r.stubhub_url ? plausibleResaleFrom(r.stubhub_from, (r as { price_from?: number | null }).price_from) : null) } as DemandEvent
  }).filter(e => e.demand_score > 0)
    .sort((a, b) => b.demand_score - a.demand_score || a.start_date.localeCompare(b.start_date))

  const unique = await dropDuplicateEvents(supabase, scored)
  // One card per show title, at most 2 per venue, no attractions: a varied list of the biggest shows.
  return mixEvents(unique, { limit, maxPerVenue: 2, maxAttractions: 0, mode: 'ranked' })
}

/** Below this many shows /hot-tickets is noindexed. */
export const HOT_TICKETS_MIN_INDEXABLE = 6
