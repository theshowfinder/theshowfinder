// How a Ticketmaster Discovery event maps to our event status.
//
// Ticketmaster's Discovery API has no "sold out" code. A show whose public sale has opened and
// which then reports `offsale` is, in practice, sold out (or its sales have closed): fans cannot
// buy it from Ticketmaster any more. Before this, every `offsale` show was stored as "upcoming",
// so a sold-out show kept a Ticketmaster "Get Tickets" button and the Gigsberg option stayed
// buried in "More Ticket Options". Marking it sold_out makes the event page lead with resale
// (Gigsberg first), which is where the affiliate money is.
//
// `offsale` BEFORE the public sale opens is just "not on sale yet" and stays "upcoming".
export type TmStatus = 'upcoming' | 'on_sale' | 'sold_out' | 'cancelled' | 'postponed'

export function mapTicketmasterStatus(
  code: string | null | undefined,
  hasPriceRanges: boolean,
  publicOnsaleStart: string | null | undefined,
  now: Date = new Date(),
): TmStatus {
  const c = (code ?? '').toLowerCase()
  if (c === 'cancelled') return 'cancelled'
  if (c === 'postponed') return 'postponed'
  if (c === 'offsale') {
    const opened = publicOnsaleStart ? Date.parse(publicOnsaleStart) : NaN
    return Number.isFinite(opened) && opened <= now.getTime() ? 'sold_out' : 'upcoming'
  }
  return hasPriceRanges ? 'on_sale' : 'upcoming'
}

/**
 * Organisers often cancel by renaming the listing ("CANCELLED - The Eminem Show UK", "Slack Babbath - CANCELLED",
 * "Sleeper *CANCELLED*") while Ticketmaster's status still says on sale (Geoff, 16 Dec 2026: 9 such shows had live
 * ticket buttons). A title that says cancelled wins. "Rescheduled" is not cancelled: those listings carry the new date.
 */
/** A title Ticketmaster marks as postponed ("The Orb - POSTPONED", 18 Dec 2026), unless it says it is not. */
export function postponedByTitle(title: string | null | undefined): boolean {
  return /(^|[^a-z])postponed([^a-z]|$)/i.test(title ?? '') && !/\bnot\s+postponed\b/i.test(title ?? '')
}

export function cancelledByTitle(title: string | null | undefined): boolean {
  return /(^|[^a-z])cancel+ed([^a-z]|$)/i.test(title ?? '') && !/\bnot\s+cancel+ed\b/i.test(title ?? '')
}
