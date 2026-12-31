// What an import may do to the status of a row we already hold (Stage 3B, 31 Dec 2026). Used by the theatre and council
// imports; the rules are sourceAuthority.ts decideStatus. Pure module.
//  - A source that SAYS cancelled or postponed is recorded, with who said it and when (details.status_said).
//  - "It is on" never undoes a cancellation unless the same source, asked directly, had said it was off itself.
//  - A row stored as cancelled without that record is left as it is and reported: we cannot tell why it was cancelled.
//  - Silence (page gone, not in the list, read failed) is not a status. Callers have nothing to write for it.
import { decideStatus, type Source, type StatusClaim } from './sourceAuthority.ts'

export interface StatusSaid { said: 'cancelled' | 'postponed'; by: string; at: string }
export interface HeldStatus { status: string; details?: Record<string, unknown> | null }
/** The source stated it is off. (Not listed any more is a different thing.) */
export const isStatedOff = (s: string): s is 'cancelled' | 'postponed' => s === 'cancelled' || s === 'postponed'
const recorded = (d: HeldStatus['details']): StatusSaid | null => { const r = d?.status_said as StatusSaid | undefined; return r && isStatedOff(r.said) && r.by && r.at ? r : null }

export type StatusChange =
  | { write: null; held: false }                                   // nothing to change
  | { write: null; held: true; why: string }                       // the source says it is on; what we hold stands
  | { write: { status: string; details: Record<string, unknown> }; held: false }

/** `by`: source and client, e.g. "spektrix/derby_theatre". `says`: what the source states about this very performance. */
export function statusChange(row: HeldStatus, says: string, by: string, source: Source, now: string): StatusChange {
  const before = recorded(row.details), details = { ...(row.details ?? {}) }
  if (isStatedOff(says)) {
    if (row.status === says && before?.said === says) return { write: null, held: false }
    // Cancelled already, by whoever: a "postponed" from a listing does not soften it.
    if (row.status === 'cancelled' && says === 'postponed' && before?.by !== by) return { write: null, held: false }
    return { write: { status: says, details: { ...details, status_said: { said: says, by, at: now } satisfies StatusSaid } }, held: false }
  }
  if (!isStatedOff(row.status)) return { write: null, held: false }
  if (!before) return { write: null, held: true, why: `stored as ${row.status} with no record of who said so` }
  const claim = (from: string, said: StatusClaim['said'], since: string, via: StatusClaim['via']): StatusClaim => ({ source, from, said, since, via })
  // Another source's record is given our own rank here, which is enough to keep it: only its own voice may undo it.
  const d = before.by === by ? decideStatus([claim(by, before.said, before.at, 'direct'), claim(by, 'live', now, 'direct')]) : null
  if (d?.status !== 'live') return { write: null, held: true, why: `${before.by} said ${before.said} on ${before.at.slice(0, 10)}` }
  delete details.status_said
  return { write: { status: says, details }, held: false }
}
