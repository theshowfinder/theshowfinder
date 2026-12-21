// Which pages earn a place in Google's index (Chris, 18 Dec 2026, after the December core update and Google's
// scaled-content policy: "republishing feeds ... without adding value"). A page stays on the site for visitors either
// way; these rules only decide what we ask Google to index and list in the sitemap. One definition, used by the
// sitemap and by each page's robots tag, so the two never disagree. Pure module for node --test.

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
}

/** How many ticket sellers the page compares. */
export function sellerCount(e: EventValueInput): number {
  return [e.tickets_url, e.see_tickets_affiliate_url, e.gigsberg_affiliate_url, e.stubhub_url, e.ttd_url, e.own_ticket_url].filter(Boolean).length
}

/**
 * An event page is worth indexing when it gives something a single seller's page doesn't:
 *  • tickets from two or more sellers side by side (our comparison), or
 *  • the organiser's own listing (often the only page about the show), or
 *  • a price together with extra facts (doors time or support acts).
 *    Considered relaxing this to "one seller plus a price" (ChatGPT review, 21 Dec 2026) but that adds ~9,000 pages
 *    that are one seller's listing restated — the "republishing feeds" Google's scaled-content policy names — so it
 *    stays strict for events. Venues and news were relaxed instead.
 * Council / tourism listings and local category pages are never indexed (they were already out of the sitemap).
 */
export function eventWorthIndexing(e: EventValueInput): boolean {
  if (e.source === 'organiser') return true
  if (e.category === 'local' || /_council$/.test(e.source ?? '')) return false
  if (sellerCount(e) >= 2) return true
  if (sellerCount(e) === 0) return false
  const priced = e.price_from != null || e.resale_from != null || e.stubhub_from != null
  const extra = !!e.doors_time || !!e.support?.length
  return priced && extra
}

/** A venue with at least this many upcoming shows is always indexed. */
export const VENUE_MIN_UPCOMING = 3

export interface VenueValueInput {
  upcoming: number
  address?: string | null
  postcode?: string | null
  website?: string | null
  capacity?: number | null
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
  return located && (!!v.website?.trim() || (v.capacity ?? 0) > 0)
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
