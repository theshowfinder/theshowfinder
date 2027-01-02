// "Do we already have this performance?", for imports about to add one (Stage 3B, 31 Dec 2026). The rules are
// performanceIdentity.ts; this only says what to do with the answer. It replaces three looser tests: the theatre import
// skipped anything at the venue within ten minutes, whatever its title; the council import skipped the same act anywhere
// that day within 45 minutes; and one run skipped a second listing with the same title and date in any venue. Pure module.
import { londonDay, londonStartMinutes, ownRef, placeOn, type EventRefsInput, type Listing } from './performanceIdentity.ts'
import { hasSeveral } from './feedReconcile.ts'
import type { VenueLike } from './venueFamily.ts'

/** Day and time as people in the UK read it, for reports. Stored times are UTC: Sister Act's 18:30Z is 19:30 in May. */
export const whenUk = (iso: string) => { const z = /Z|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`, m = londonStartMinutes(z); return `${londonDay(z)} ${m === null ? 'no time' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`}` }

export interface HeldCopy extends Listing { id: string; status: string; label: string }
export type CopyAnswer =
  | { kind: 'new' }
  | { kind: 'listed'; copy: HeldCopy }                 // the same performance, on the site
  | { kind: 'off'; copy: HeldCopy; why: string }       // the same performance, held as cancelled, postponed or no longer listed
  | { kind: 'review'; copies: HeldCopy[]; why: string }   // could be the same: not added, and named for a person

/** An event row as something to compare with. Its own source's id goes along, so two starts from one seller stay two. */
export function copyOf(e: EventRefsInput & { title: string; start_date: string; doors_time?: string | null; category?: string | null; status: string; venue: VenueLike; acts?: string[] }): HeldCopy {
  return { id: e.id, title: e.title, start: e.start_date, doors: e.doors_time ?? null, venue: e.venue, acts: e.acts ?? [], sport: e.category === 'sports', ref: ownRef(e), status: e.status, label: `${e.title} | ${e.venue.name ?? ''} | ${whenUk(e.start_date)} | ${e.source ?? 'ticketmaster'} | ${e.status} | ${e.id}` }
}

/** `siblings`: the source's other performances, which show whether the day has more than one. */
export function findCopy(row: Listing, held: HeldCopy[], siblings: Listing[] = []): CopyAnswer {
  const p = placeOn(row, held, { several: hasSeveral(row, [...held, ...siblings]) })
  if (p.page) return ['upcoming', 'on_sale', 'sold_out'].includes(p.page.status) ? { kind: 'listed', copy: p.page } : { kind: 'off', copy: p.page, why: `we hold this performance as ${p.page.status}` }
  return p.verdict === 'uncertain' ? { kind: 'review', copies: p.ids, why: p.why } : { kind: 'new' }
}
