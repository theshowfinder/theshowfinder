// Which source is believed about what (Stage 3, 31 Dec 2026). Pure module for node --test.
// Until now the last job to run won: Bradford's tourism site put Trainspotting back on sale hours after its seller's
// cancellation had been applied, and a page missing from Birmingham's site cancelled ten days of badminton.
import { londonDay, type Provider } from './performanceIdentity.ts'

/** Higher is believed over lower. The people putting the show on, then who sells it, then resale, then listings. */
export const AUTHORITY: Record<Provider | 'fixture_list' | 'person', number> = {
  person: 100,          // set by hand in the admin
  organiser: 90,        // listed it themselves
  fixture_list: 85,     // the league's own kick-off times
  spektrix: 80,         // the theatre's own box office
  ticketmaster: 70,
  see_tickets: 60,
  gigsberg: 30, stubhub: 30,   // resale: they learn late, and guess dates before they are announced
  council: 20,          // tourism listings: copied from others, rarely updated
}
export type Source = keyof typeof AUTHORITY
const FACE_VALUE = 60   // at or above: sells the ticket itself, so knows whether the show is on

export type Said =
  | 'live' | 'cancelled' | 'postponed'
  | 'absent'     // a complete, healthy read of the source did not contain it
  | 'unknown'    // the read failed, was partial, or did not get that far: says nothing at all
export interface StatusClaim { source: Source; said: Said; at: string }
export interface StatusDecision { status: 'live' | 'cancelled' | 'postponed' | 'unlisted'; by: Source | null; why: string }

/**
 * The status, from everything the sources said (latest claim per source counts).
 *  - Only a source that SAYS cancelled cancels. Absence, a missing page or a failed read never does: with nobody left
 *    listing it a show is 'unlisted' (off the lists, its page says so), which any source can undo.
 *  - A cancellation is undone only by a source at least as authoritative, speaking later.
 *  - A resale or tourism site saying "cancelled" does not overrule a seller who is still selling.
 */
export function decideStatus(claims: StatusClaim[]): StatusDecision {
  const latest = new Map<Source, StatusClaim>()
  for (const c of [...claims].sort((a, b) => a.at.localeCompare(b.at))) {
    if (c.said === 'unknown') continue
    // Sellers drop a cancelled show from their feed soon after: that silence does not take the cancellation back.
    const before = latest.get(c.source)?.said
    if (c.said === 'absent' && (before === 'cancelled' || before === 'postponed')) continue
    latest.set(c.source, c)
  }
  const all = [...latest.values()].sort((a, b) => AUTHORITY[b.source] - AUTHORITY[a.source] || b.at.localeCompare(a.at))
  const live = all.filter(c => c.said === 'live')
  for (const c of all) {
    if (c.said !== 'cancelled' && c.said !== 'postponed') continue
    const against = live.find(l => AUTHORITY[l.source] >= AUTHORITY[c.source] && (l.at > c.at || AUTHORITY[l.source] > AUTHORITY[c.source]))
    if (!against) return { status: c.said, by: c.source, why: live.length ? `${c.source} says so; ${live[0].source} does not outrank it` : `${c.source} says so` }
  }
  if (live.length) return { status: 'live', by: live[0].source, why: `${live[0].source} lists it` }
  return { status: 'unlisted', by: all[0]?.source ?? null, why: all.length ? 'no source lists it any more; nobody said cancelled' : 'nothing known' }
}

export interface TimeClaim { source: Source; start: string; hasTime: boolean; at: string }
/**
 * The start to show. Highest authority that gives a time; among equals the latest. A source with only a date never
 * replaces a time, and a different DAY from a lower source is not followed, only reported.
 */
export function decideStart(claims: TimeClaim[]): { start: string; by: Source; disagree: Source[] } | null {
  const best = [...claims].sort((a, b) => Number(b.hasTime) - Number(a.hasTime) || AUTHORITY[b.source] - AUTHORITY[a.source] || b.at.localeCompare(a.at))
  const top = [...claims].sort((a, b) => AUTHORITY[b.source] - AUTHORITY[a.source] || b.at.localeCompare(a.at))[0]
  if (!top) return null
  const day = londonDay
  const pick = top.hasTime ? top : best.find(c => c.hasTime && day(c.start) === day(top.start)) ?? top
  return { start: pick.start, by: pick.source, disagree: [...new Set(claims.filter(c => day(c.start) !== day(pick.start)).map(c => c.source))] }
}

/** Whether a source may be the reason we send someone to buy. Tourism pages are information, not sellers. */
export const sellsTickets = (s: Source) => s !== 'council' && s !== 'fixture_list' && s !== 'person'
export const sellsAtFaceValue = (s: Source) => AUTHORITY[s] >= FACE_VALUE && AUTHORITY[s] <= 90 && s !== 'fixture_list'
