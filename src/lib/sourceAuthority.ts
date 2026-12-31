// Which source is believed about what (Stage 3, 31 Dec 2026; corrected after independent review). Pure module.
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
  | 'live' | 'sold_out' | 'cancelled' | 'postponed'   // stated by the source
  | 'absent'     // a complete, healthy read of THIS source (and this production) did not contain it
  | 'unknown'    // the read failed, was partial, or did not get that far: says nothing at all
export interface StatusClaim {
  source: Source
  /** Exactly who said it: the offer's refKey (provider/client:performance id), or "person:<name>". */
  from: string
  said: Said
  /** When we first heard it. Hearing the same thing again does NOT move this: a repeat is not news. */
  since: string
  /** When the source itself says it changed, if it tells us. */
  sourceAt?: string
  /** direct: we asked the seller's own system about this performance. feed: a file or page that may be old. */
  via: 'direct' | 'feed' | 'person'
}
export interface StatusDecision {
  /** unknown: nothing was ever confirmed. Callers keep what they have. */
  status: 'live' | 'sold_out' | 'cancelled' | 'postponed' | 'unlisted' | 'unknown'
  by: string | null
  why: string
  /** The sources disagree, or someone seems to have brought it back without proof: a person should look. */
  review: boolean
}
const when = (c: StatusClaim) => c.sourceAt ?? c.since
const isOff = (s: Said) => s === 'cancelled' || s === 'postponed'
const isOn = (s: Said) => s === 'live' || s === 'sold_out'
/** Proof that "it is on" is newer than a cancellation, not an old copy read late. */
const proven = (on: StatusClaim, off: StatusClaim) => when(on) > when(off) && (on.via !== 'feed' || !!on.sourceAt)

/**
 * The status, from everything the sources said. Import order never matters, only who said it, when, and how we know.
 *  - Only a source that SAYS cancelled cancels. Silence never does: with nobody left listing it a show is 'unlisted'.
 *  - A failed or partial read changes nothing: the last confirmed status stays.
 *  - A cancellation newer than the "it is on" of a higher source stands, and is flagged. (That "on" is older news.)
 *  - It is undone only by the same source or one at least as high, saying so later, with proof. A feed read later that
 *    still carries the show is no proof.
 *  - A source that drops a show it cancelled has not taken the cancellation back.
 */
export function decideStatus(claims: StatusClaim[]): StatusDecision {
  const order = [...claims].sort((a, b) => when(a).localeCompare(when(b)) || Number(isOff(a.said)) - Number(isOff(b.said)) || a.from.localeCompare(b.from))
  const now = new Map<string, StatusClaim>()
  let doubted = false
  for (const c of order) {
    if (c.said === 'unknown') continue
    const before = now.get(c.from)
    if (before && isOff(before.said)) {
      if (c.said === 'absent') continue
      if (isOn(c.said) && !proven(c, before)) { doubted = true; continue }
    }
    now.set(c.from, c)
  }
  const all = [...now.values()].sort((a, b) => AUTHORITY[b.source] - AUTHORITY[a.source] || when(b).localeCompare(when(a)) || a.from.localeCompare(b.from))
  const on = all.filter(c => isOn(c.said))
  const standing = all.find(c => isOff(c.said) && !on.some(l => AUTHORITY[l.source] >= AUTHORITY[c.source] && proven(l, c)))
  if (standing) {
    const against = on.find(l => AUTHORITY[l.source] >= AUTHORITY[standing.source])
    return { status: standing.said as 'cancelled' | 'postponed', by: standing.from, review: !!against || doubted, why: against ? `${standing.source} says ${standing.said}, later than ${against.source} said it was on` : doubted ? `${standing.source} says ${standing.said}; it was listed again since, without proof it is back` : `${standing.source} says ${standing.said}` }
  }
  if (on.length) return { status: on[0].said as 'live' | 'sold_out', by: on[0].from, review: false, why: `${on[0].source} says ${on[0].said}` }
  if (all.length) return { status: 'unlisted', by: all[0].from, review: false, why: 'no source lists it any more; nobody said cancelled' }
  return { status: 'unknown', by: null, review: false, why: 'nothing confirmed' }
}

export interface TimeClaim { source: Source; start: string; hasTime: boolean; since: string; sourceAt?: string }
/**
 * The start to show: the highest source, and among equals the latest news. One set by hand stays until a person changes it.
 * A source with only a date never replaces a time, and another DAY from a lower source is not followed. `review`: a
 * later claim disagrees, so what we show may be out of date.
 */
export function decideStart(claims: TimeClaim[]): { start: string; by: Source; disagree: Source[]; review: boolean } | null {
  const at = (c: TimeClaim) => c.sourceAt ?? c.since
  const ranked = [...claims].sort((a, b) => AUTHORITY[b.source] - AUTHORITY[a.source] || at(b).localeCompare(at(a)))
  const top = ranked[0]
  if (!top) return null
  const day = londonDay
  const pick = top.hasTime ? top : ranked.find(c => c.hasTime && day(c.start) === day(top.start)) ?? top
  const other = claims.filter(c => c !== pick && (day(c.start) !== day(pick.start) || (c.hasTime && pick.hasTime && Date.parse(c.start) !== Date.parse(pick.start))))
  return { start: pick.start, by: pick.source, disagree: [...new Set(other.map(c => c.source))], review: other.some(c => at(c) > at(pick)) }
}

/** Whether a source may be the reason we send someone to buy. Tourism pages are information, not sellers. */
export const sellsTickets = (s: Source) => s !== 'council' && s !== 'fixture_list' && s !== 'person'
export const sellsAtFaceValue = (s: Source) => AUTHORITY[s] >= FACE_VALUE && AUTHORITY[s] <= 90 && s !== 'fixture_list'
