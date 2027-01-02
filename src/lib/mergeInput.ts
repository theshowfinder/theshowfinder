// What the nightly merge is given: our pages and the sellers' listings, in the shared terms. Pure module, used by the job
// and by the replay.
import { BUTTONS, type ButtonKey, type PlanEvent } from './mergePlan.ts'
import type { Listing } from './performanceIdentity.ts'
import { SELLERS, toFeedRows, type Seller, type SellerRow, type SiteEvent, type VenueBook } from './sellerPages.ts'

export type MergeSiteEvent = SiteEvent & Partial<Record<ButtonKey, string | null>> & { own_ticket_url?: string | null; created_at?: string | null; organiser_id?: string | null }
/** What the merge reads beyond what the seller jobs do. */
export const MERGE_COLUMNS = ', tickets_url, viagogo_url, ttd_url, own_ticket_url, created_at, organiser_id'
/** Where people's tickets hang on an event: a row in any of these keeps its page out of every automatic merge. */
export const DIRECT_TABLES = ['ticket_types', 'ticket_orders', 'tickets', 'discount_codes'] as const
export const organiserPage = (e: { source: string | null; organiser_id?: string | null }) => e.source === 'organiser' || !!e.organiser_id
const KEYS = Object.keys(BUTTONS) as ButtonKey[]

/** `ticketed`: the events that have a row in DIRECT_TABLES. */
export function toPlanEvents(events: MergeSiteEvent[], book: VenueBook, ticketed: Set<string>): PlanEvent[] {
  const folded = new Map<string, number>()
  for (const e of events) if (e.merged_into) folded.set(e.merged_into, (folded.get(e.merged_into) ?? 0) + 1)
  return events.map(e => ({
    id: e.id, title: e.title, slug: e.slug, source: e.source, source_url: e.source_url, ticketmaster_id: e.ticketmaster_id, status: e.status, start_date: e.start_date, doors: e.doors_time,
    merged_into: e.merged_into, is_addon: !!e.is_addon, venue: book.of(e.venue_id), goneFromTicketmaster: !!e.gone, sport: e.category === 'sports',
    tickets_url: e.tickets_url ?? null, created_at: e.created_at ?? null, sellers: [...KEYS, 'own_ticket_url' as const].filter(k => e[k]).length,
    links: { ...Object.fromEntries(KEYS.map(k => [k, e[k] ?? null])), own_ticket_url: e.own_ticket_url ?? null, source: e.source }, direct: organiserPage(e) || ticketed.has(e.id), folded: folded.get(e.id) ?? 0, said: e.said,
  }))
}

/** What the sellers list, to tell a day with two performances from a day with one. */
export const sellerEvidence = (catalogues: Partial<Record<Seller, SellerRow[]>>, book: VenueBook, now: string): Listing[] =>
  SELLERS.flatMap(s => toFeedRows(s, catalogues[s] ?? [], book, now).map(r => ({ title: r.title, start: r.start, venue: r.venue, ref: r.ref, sport: r.sport })))
