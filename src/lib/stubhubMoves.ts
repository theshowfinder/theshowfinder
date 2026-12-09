// Shows we created from the StubHub catalogue (source 'stubhub') can move: football fixtures get re-arranged for TV,
// tours reschedule. StubHub keeps the same event id but the row gets a new date and a new URL, so our page was left on
// the old date with its StubHub link cleared (audit 9 Dec 2026: Liverpool v Bournemouth, Celtic v Hibs, Brentford v
// Man Utd...). This decides what to do with each of our pages. Pure module (relative imports) for node --test.
import { londonToUtcIso } from './feedImportRules.ts'

/** StubHub's event id from one of its URLs (".../event/107678728/") or our slug ("...-sh107678728"). */
export function stubhubEventId(value: string | null | undefined): string | null {
  if (!value) return null
  const m = value.match(/\/event\/(\d+)/) ?? value.match(/-sh(\d+)$/)
  return m ? m[1] : null
}

export type MovePlan =
  | { kind: 'merge'; into: string }                       // the new date is already another page of ours: fold this one into it
  | { kind: 'move'; start: string; url: string }          // nothing else has the new date: move this page and relink it
  | null

export function planStubHubMove(
  e: { id: string; start_date: string; source_url: string | null },
  row: { url: string; event_date: string | null; event_time: string | null; matched_event_id: string | null } | undefined,
): MovePlan {
  if (!row || !row.event_date || row.url === e.source_url) return null
  if (row.matched_event_id && row.matched_event_id !== e.id) return { kind: 'merge', into: row.matched_event_id }
  const start = londonToUtcIso(row.event_date, row.event_time)
  if (start === new Date(e.start_date).toISOString() && row.url === e.source_url) return null
  return { kind: 'move', start, url: row.url }
}
