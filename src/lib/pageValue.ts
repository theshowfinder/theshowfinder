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
 * Council / tourism listings and local category pages are never indexed (they were already out of the sitemap).
 */
export function eventWorthIndexing(e: EventValueInput): boolean {
  if (e.source === 'organiser') return true
  if (e.category === 'local' || /_council$/.test(e.source ?? '')) return false
  if (sellerCount(e) >= 2) return true
  const priced = e.price_from != null || e.resale_from != null || e.stubhub_from != null
  const extra = !!e.doors_time || !!e.support?.length
  return priced && extra
}

/** A venue page with fewer upcoming shows than this is thin: kept for visitors, out of the index. */
export const VENUE_MIN_UPCOMING = 3

/** News stories: only the headline stories (bigger tours) are indexed; the rest repeat the artist page. */
export function storyWorthIndexing(s: { is_headline: boolean | null; published_at: string | null }, now = Date.now()): boolean {
  if (!s.is_headline) return false
  return !!s.published_at && now - Date.parse(s.published_at) <= 90 * 86_400_000
}
