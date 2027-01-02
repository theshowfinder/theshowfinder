// What an import may do to the status of a row we already hold (Stage 3B, 31 Dec 2026). Used by the theatre and council
// imports; the order of belief is sourceAuthority.ts. Pure module.
//  - A source that SAYS cancelled or postponed is recorded, with who said it and when (details.status_said).
//  - It does not overwrite what a higher source or a person decided, nor take off a show a ticket seller still sells on
//    the word of a listings site. Those are conflicts: nothing is written and a person is told.
//  - "It is on" undoes a cancellation only when the same source made it AND we asked that source's own system about this
//    performance (via 'direct': a theatre's box office). A listings page read again (via 'feed') may simply be old.
//  - A row stored as cancelled without a record stays cancelled. A source that says "cancelled" about it in so many words is
//    recorded, as confirming it (`confirms`): who decided it first is still unknown, so that source alone cannot undo it.
//    A higher source that confirms a lower one's cancellation takes over the record; a lower one never does.
//  - Silence (page gone, not in the list, read failed) is not a status. Callers have nothing to write for it.
import { AUTHORITY, decideStatus, sellsAtFaceValue, type Source, type StatusClaim } from './sourceAuthority.ts'

/** confirms: it was already stored as off, with no record of who decided that, when this source said so. */
export interface StatusSaid { said: 'cancelled' | 'postponed'; by: string; at: string; confirms?: true }
export interface HeldStatus { status: string; details?: Record<string, unknown> | null }
/** by: source and client, e.g. "spektrix/derby_theatre". sold: a ticket seller's own link is on the row. */
export interface Speaker { source: Source; by: string; via: 'direct' | 'feed'; sold?: boolean }
/** The source stated it is off. (Not listed any more is a different thing.) */
export const isStatedOff = (s: string): s is 'cancelled' | 'postponed' => s === 'cancelled' || s === 'postponed'
const recorded = (d: HeldStatus['details']): StatusSaid | null => { const r = d?.status_said as StatusSaid | undefined; return r && isStatedOff(r.said) && r.by && r.at ? r : null }
/** The rank of whoever made a record: the word before the slash. One we don't know is never outranked. */
const rankOf = (by: string) => AUTHORITY[by.split('/')[0] as Source] ?? Infinity

/**
 * What Ticketmaster's feed may put over a cancellation a person recorded (details.status_said, by "person/<name>"): nothing.
 * Its separate premium listing for a cancelled show can stay "on sale" for months (Hear'Say & Liberty X, Newcastle, 2027),
 * and the feed replaces status and details whole. A row without such a record is the feed's, as before.
 */
export function keepPersonsWord<T extends { status: string; details: object | null }>(existing: { status: string; details: object | null } | null | undefined, incoming: T): T {
  const before = recorded(existing?.details as HeldStatus['details'])
  if (!before || !before.by.startsWith('person/')) return incoming
  return { ...incoming, status: before.said, details: { ...(incoming.details ?? {}), status_said: before } }
}

export type StatusChange =
  | { write: null; held: false }                                   // nothing to change
  | { write: null; held: true; why: string }                       // what the source says conflicts with what we hold, which stands
  | { write: { status: string; details: Record<string, unknown> }; held: false; confirms?: true }   // confirms: only the record is new, the status is not

/** `says`: what the source states about this very performance. */
export function statusChange(row: HeldStatus, says: string, who: Speaker, now: string): StatusChange {
  const before = recorded(row.details), details = { ...(row.details ?? {}) }
  const keep = (why: string): StatusChange => ({ write: null, held: true, why })
  if (isStatedOff(says)) {
    if (isStatedOff(row.status)) {
      if (row.status === says) {
        if (before && (before.by === who.by || rankOf(before.by) >= AUTHORITY[who.source])) return { write: null, held: false }
        return { write: { status: says, details: { ...details, status_said: { said: says, by: who.by, at: now, ...(!before || before.confirms ? { confirms: true } : {}) } satisfies StatusSaid } }, held: false, confirms: true }
      }
      if (!before) return keep(`${who.by} says ${says}; stored as ${row.status} with no record of who said so`)
      if (before.by !== who.by && rankOf(before.by) >= AUTHORITY[who.source]) return keep(`${who.by} says ${says}; ${before.by} said ${before.said}`)
    } else if (!sellsAtFaceValue(who.source)) {
      if (row.status === 'sold_out') return keep(`${who.by} says ${says}; its seller says sold out`)
      if (who.sold) return keep(`${who.by} says ${says}; a ticket seller still lists it`)
    }
    return { write: { status: says, details: { ...details, status_said: { said: says, by: who.by, at: now } satisfies StatusSaid } }, held: false }
  }
  if (!isStatedOff(row.status)) return { write: null, held: false }
  if (!before) return keep(`stored as ${row.status} with no record of who said so`)
  if (before.by !== who.by) return keep(`${before.by} said ${before.said} on ${before.at.slice(0, 10)}`)
  if (before.confirms) return keep(`it was already stored as ${row.status} when ${before.by} confirmed it; who decided it first is not known`)
  const claim = (said: StatusClaim['said'], since: string): StatusClaim => ({ source: who.source, from: who.by, said, since, via: who.via })
  if (decideStatus([claim(before.said, before.at), claim('live', now)]).status !== 'live') return keep(`it said ${before.said} itself on ${before.at.slice(0, 10)}; listed again without proof that it is back`)
  delete details.status_said
  return { write: { status: says, details }, held: false }
}
