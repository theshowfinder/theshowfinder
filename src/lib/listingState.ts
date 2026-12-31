// What an event's status means everywhere on the site: one table for booking, discovery, sitemap, markup and wording
// (Stage 3, 31 Dec 2026). "unlisted" is its own state: every source that had the show stopped listing it and nobody said
// it was cancelled. Until now that was stored as "cancelled" with a marker (removed_from_ticketmaster_at), or without one.
// Pure module.

export type ListingState = 'live' | 'sold_out' | 'cancelled' | 'postponed' | 'unlisted'

export interface StateMeaning {
  /** In lists, search, city and artist pages, emails, and the sitemap. */
  discover: boolean
  /** Official ticket buttons work. */
  book: boolean
  /** Resale is offered. */
  resale: boolean
  /** The event's own page may be indexed (if it is good enough otherwise). */
  index: boolean
  /** What markup says. null: no Event markup, because we know neither "on" nor "off". */
  schema: 'EventScheduled' | 'EventCancelled' | 'EventPostponed' | null
}
export const STATE: Record<ListingState, StateMeaning> = {
  live:      { discover: true,  book: true,  resale: true,  index: true,  schema: 'EventScheduled' },
  sold_out:  { discover: true,  book: false, resale: true,  index: true,  schema: 'EventScheduled' },
  postponed: { discover: false, book: false, resale: false, index: true,  schema: 'EventPostponed' },
  cancelled: { discover: false, book: false, resale: false, index: false, schema: 'EventCancelled' },
  unlisted:  { discover: false, book: false, resale: false, index: false, schema: null },
}

/** An event's state. A status we don't know is never taken for "on sale". */
export function listingState(e: { status: string; title?: string | null; details?: unknown }): ListingState {
  if (e.status === 'upcoming' || e.status === 'on_sale') return 'live'
  if (e.status === 'sold_out' || e.status === 'postponed') return e.status
  if (e.status === 'cancelled') return (e.details as Record<string, unknown> | null | undefined)?.removed_from_ticketmaster_at && !/cancel/i.test(e.title ?? '') ? 'unlisted' : 'cancelled'
  return 'unlisted'
}

/** Not going ahead as far as we can say: cancelled, postponed or no longer listed. The one test for "leave it out". */
export const isOffStatus = (status: string): boolean => !STATE[listingState({ status })].discover
