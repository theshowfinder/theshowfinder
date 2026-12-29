// Seller listings first (Chris, 28 Dec 2026: "keep the Ticketmaster, See Tickets or affiliate links first and only use
// local links where these are not available"). For a possible duplicate from the listings check - same venue, same UK
// day, similar title (Red Richardson / Red Richardson: Premium Economy, The Attic Southampton, 5 Feb 2027) - when one
// listing has a ticket seller's link and the other has none, the one without is folded into the seller's listing.
// Two seller listings, or two without sellers, stay in the queue for a person. Pure module for node --test.

export interface PairRow {
  id: string; venue_id: string | null; start_date: string; merged_into: string | null; status: string
  tickets_url?: string | null; see_tickets_affiliate_url?: string | null; gigsberg_affiliate_url?: string | null
  stubhub_url?: string | null; ttd_url?: string | null; viagogo_url?: string | null; gigsberg_url?: string | null
}
export type PairDecision = { action: 'fold'; keep: string; fold: string } | { action: 'close' } | { action: 'review' }

const LIVE = new Set(['upcoming', 'on_sale', 'sold_out'])
export const hasSeller = (e: PairRow) => !!(e.tickets_url || e.see_tickets_affiliate_url || e.gigsberg_affiliate_url || e.stubhub_url || e.ttd_url || e.viagogo_url || e.gigsberg_url)
const ukDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(iso))

export function decidePair(a: PairRow | null, b: PairRow | null, now: number): PairDecision {
  // Nothing left to decide: a listing gone, past, folded or no longer live.
  const done = (e: PairRow | null) => !e || e.merged_into !== null || !LIVE.has(e.status) || Date.parse(e.start_date) < now
  if (done(a) || done(b)) return { action: 'close' }
  if (!a!.venue_id || a!.venue_id !== b!.venue_id || ukDay(a!.start_date) !== ukDay(b!.start_date)) return { action: 'review' }
  const sa = hasSeller(a!), sb = hasSeller(b!)
  if (sa === sb) return { action: 'review' }
  return sa ? { action: 'fold', keep: a!.id, fold: b!.id } : { action: 'fold', keep: b!.id, fold: a!.id }
}
