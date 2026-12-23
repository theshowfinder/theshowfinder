// Search-result title and description for event pages. Pure (no imports) so `node --test` runs it.
//
// Search Console (12 Nov 2026): our best-converting searches are "<act> <venue/city> set times / stage times /
// start time / who is supporting" (46 queries, ~5% click rate, positions 2–9), because event pages already answer
// them (doors, listed start, support acts, set-times FAQ). So:
//  • a gig in the next 30 days says "Set Times" (only with real act times) or "Start Time" in its title, and
//  • the description leads with the facts people want: date, doors, start, support.
// Nothing invented: only times and acts we hold.

/** The root layout appends " | TheShowFinder" (16 chars); Bing flags titles over 70, so our part stays within 54. */
const TITLE_BUDGET = 54
const DESC_BUDGET = 158
export const SET_TIMES_WINDOW_DAYS = 30

/** A title that never runs past the budget: the venue goes first, then the event name is cut at a word. */
function fitTitle(a: { title: string; venueStr: string | null; venueName?: string | null; shortDate: string }): string {
  const tries = [
    a.venueStr ? `${a.title} at ${a.venueStr} – ${a.shortDate}` : null,
    a.venueName ? `${a.title} at ${a.venueName} – ${a.shortDate}` : null,
    `${a.title} – ${a.shortDate}`,
  ].filter((o): o is string => Boolean(o))
  const fits = tries.find(o => o.length <= TITLE_BUDGET)
  if (fits) return fits
  const room = TITLE_BUDGET - ` – ${a.shortDate}`.length - 1
  const cut = a.title.slice(0, room).replace(/[\s,:;–-]+\S*$/, '').trim() || a.title.slice(0, room)
  return `${cut}… – ${a.shortDate}`
}

// Titles promise only what the page has (Chris, 18 Dec 2026: "I don't want to mislead people"). Until then every gig in
// the next 30 days said "Set Times" although almost none of the pages had set times. Now:
//  • "Set Times" only when the listing gives act-by-act times (showTimes.parseActTimes);
//  • otherwise "Start Time" only when we know the time is the start (timeTruth.ts, 23 Dec 2026: Ticketmaster's single
//    time is often doors, and a premium package's is its arrival time);
//  • only for gigs, comedy and nights out in the next 30 days; everything else keeps the plain title.
const TIMED_CATEGORIES = new Set(['concert', 'comedy', 'festival', 'club', 'nightlife'])

export function eventSeoTitle(a: { title: string; venueStr: string | null; venueName?: string | null; shortDate: string; daysAway: number; category?: string | null; hasStart?: boolean; hasActTimes?: boolean }): string {
  const base = fitTitle(a)
  if (a.daysAway < 0 || a.daysAway > SET_TIMES_WINDOW_DAYS) return base
  if (a.category && !TIMED_CATEGORIES.has(a.category)) return base
  const label = a.hasActTimes ? 'Set Times' : a.hasStart ? 'Start Time' : null
  if (!label) return base
  const options = [
    a.venueStr ? `${a.title}, ${a.venueStr}: ${label} & Tickets – ${a.shortDate}` : null,
    a.venueName ? `${a.title}, ${a.venueName}: ${label} – ${a.shortDate}` : null,
    `${a.title}: ${label} & Tickets – ${a.shortDate}`,
    `${a.title} ${label} – ${a.shortDate}`,
  ].filter((o): o is string => Boolean(o))
  return options.find(o => o.length <= TITLE_BUDGET) ?? base
}

function joinNames(n: string[]): string {
  return n.length <= 1 ? (n[0] ?? '') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`
}

export function eventSeoDescription(a: { title: string; venueName: string | null; city: string | null; dateStr: string; doors: string | null; start: string | null; support?: string[] | null; finish?: string | null; hasActTimes?: boolean; timeKind?: 'start' | 'premium' | 'listed' | 'none' }): string {
  const where = a.venueName ? ` at ${a.venueName}${a.city && !a.venueName.toLowerCase().includes(a.city.toLowerCase()) ? `, ${a.city}` : ''}` : ''
  // Only a time we know is the start is called the start (timeTruth.ts, 23 Dec 2026).
  const kind = a.timeKind ?? 'start'
  const times = a.doors && a.start && kind === 'start' ? ` Doors ${a.doors}, show ${a.start}.`
    : a.start && kind === 'start' ? ` Starts ${a.start}.`
    : a.start && kind === 'listed' ? ` Listed time ${a.start}.`
    : a.doors ? ` Doors ${a.doors}.` : ''
  const finish = a.finish ? ` Finishes by ${a.finish}.` : ''
  const support = a.support?.length ? ` With ${joinNames(a.support.slice(0, 2))}.` : ''
  // Say only what the page has: set times only when the listing gives them.
  const tail = a.hasActTimes ? ' Set times and tickets from official sellers.' : ' Tickets from official sellers.'
  const full = `${a.title}${where} on ${a.dateStr}.${times}${finish}${support}${tail}`
  if (full.length <= DESC_BUDGET) return full
  const shorter = `${a.title}${where} on ${a.dateStr}.${times}${finish}${support}`
  return shorter.length <= DESC_BUDGET ? shorter : `${a.title}${where} on ${a.dateStr}.${times}`.slice(0, DESC_BUDGET)
}
