// Which pages earn a place in Google's index (Chris, 18 Dec 2026, after the December core update and Google's
// scaled-content policy: "republishing feeds ... without adding value"). A page stays on the site for visitors either
// way; these rules only decide what we ask Google to index and list in the sitemap. One definition, used by the
// sitemap and by each page's robots tag, so the two never disagree. Pure module for node --test.
import { STATE, listingState } from './listingState.ts'
import { isListingAddon } from './listingAddons.ts'
import { isEventPast } from './pastEvents.ts'
import { isRepeatPerformance } from './repeatPerformances.ts'

export interface EventValueInput {
  source: string | null
  category: string | null
  tickets_url?: string | null
  see_tickets_affiliate_url?: string | null
  gigsberg_affiliate_url?: string | null
  stubhub_url?: string | null
  ttd_url?: string | null
  own_ticket_url?: string | null
  price_from?: number | string | null
  resale_from?: number | string | null
  stubhub_from?: number | string | null
  doors_time?: string | null
  support?: string[] | null
  /** An age limit stated by the seller (details.age). */
  age?: string | null
  /** How many other upcoming UK dates the headline act has (the page lists them under "More dates"). */
  otherDates?: number
  /** The venue block has real facts: postcode plus capacity or website. */
  venueFacts?: boolean
}

/** How many ticket sellers the page compares. */
export function sellerCount(e: EventValueInput): number {
  return [e.tickets_url, e.see_tickets_affiliate_url, e.gigsberg_affiliate_url, e.stubhub_url, e.ttd_url, e.own_ticket_url].filter(Boolean).length
}

/**
 * An event page is worth indexing when it gives something a single seller's page doesn't:
 *  • tickets from two or more sellers side by side (our comparison), or
 *  • the organiser's own listing (often the only page about the show), or
 *  • a price together with show facts (doors, support acts, age limit), or
 *  • one seller plus at least three of four things the page really shows (Chris, 21 Dec 2026: raise pages to the bar
 *    by what they give a visitor, never take events off): a price; show facts (doors, support acts, age limit); the
 *    act's other UK dates (two or more, listed under "More dates"); and venue facts (postcode plus capacity or website).
 *    "One seller plus a price" alone was rejected: one seller's listing restated is the feed-republishing Google's
 *    scaled-content policy names. As pages gain facts (enrichment jobs), they cross the bar on their own.
 * Council / tourism listings and local category pages are never indexed (they were already out of the sitemap).
 */
export function eventWorthIndexing(e: EventValueInput): boolean {
  if (e.source === 'organiser') return true
  if (e.category === 'local' || /_council$/.test(e.source ?? '')) return false
  if (sellerCount(e) >= 2) return true
  if (sellerCount(e) === 0) return false
  const priced = e.price_from != null || e.resale_from != null || e.stubhub_from != null
  const facts = !!e.doors_time || !!e.support?.length || !!e.age
  return (priced && facts) || usefulnessScore(e) >= 3
}

export interface EventPageInput extends EventValueInput { title: string; status: string; start_date: string }

/**
 * Whether an event's own page is one we ask Google to index: the single answer for the page's robots tag AND the
 * sitemap (29 Dec 2026: they had drifted apart, and the sitemap listed 71 noindex and 18 missing event pages).
 * `duplicate`: another listing's page stands for this show. `earlierPerformances`: listed performances of the same
 * show (same title, same venue) still to come before this one.
 */
export function eventPageIndexable(e: EventPageInput, ctx: { duplicate: boolean; earlierPerformances: number }): boolean {
  if (isListingAddon(e.title) || !STATE[listingState({ status: e.status })].index || isEventPast(e.start_date)) return false
  if (ctx.duplicate || isRepeatPerformance(ctx.earlierPerformances)) return false
  return eventWorthIndexing(e)
}

/** The venue facts that count towards an event page: postcode plus capacity, website or a station nearby. */
export function venueHasFacts(v: { postcode?: string | null; capacity?: number | null; website?: string | null } | null | undefined, station: boolean): boolean {
  return !!v?.postcode?.trim() && ((v.capacity ?? 0) > 0 || !!v.website?.trim() || station)
}

/** 0-4: price, show facts, other tour dates, venue facts. */
export function usefulnessScore(e: EventValueInput): number {
  const priced = e.price_from != null || e.resale_from != null || e.stubhub_from != null
  const facts = !!e.doors_time || !!e.support?.length || !!e.age
  const tour = (e.otherDates ?? 0) >= 2
  return Number(priced) + Number(facts) + Number(tour) + Number(!!e.venueFacts)
}

/** A venue with at least this many upcoming shows is always indexed. */
export const VENUE_MIN_UPCOMING = 3

export interface VenueValueInput {
  upcoming: number
  address?: string | null
  postcode?: string | null
  website?: string | null
  capacity?: number | null
  /** A rail station or Underground/tram stop nearby (nearestStations.ts). */
  station?: boolean
}

/**
 * A venue page is worth indexing when it has three or more shows on, or when it has something on and real facts
 * about the place (address with postcode, plus its website or capacity): a small independent theatre with two shows
 * is still a useful page (ChatGPT review, 21 Dec 2026). A venue with nothing on is never indexed.
 */
export function venueWorthIndexing(v: VenueValueInput): boolean {
  if (v.upcoming >= VENUE_MIN_UPCOMING) return true
  if (v.upcoming < 1) return false
  const located = !!v.address?.trim() && !!v.postcode?.trim()
  return located && (!!v.website?.trim() || (v.capacity ?? 0) > 0 || !!v.station)
}

/**
 * News stories: only the headline stories (bigger tours) are indexed; the rest repeat the artist page. A headline
 * story stays indexed for 90 days, and after that for as long as any show it covers is still to come (ChatGPT review,
 * 21 Dec 2026: a tour announced in September is still the useful page in January).
 */
export function storyWorthIndexing(s: { is_headline: boolean | null; published_at: string | null }, now = Date.now(), hasUpcomingShow = false): boolean {
  if (!s.is_headline || !s.published_at) return false
  return now - Date.parse(s.published_at) <= 90 * 86_400_000 || hasUpcomingShow
}
