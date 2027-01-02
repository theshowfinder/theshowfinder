// StubHub keeps an event's id when its date changes, while its address and our slug change or go stale (audit 9 Dec 2026).
// What to do with a page whose show moved is decided in feedReconcile.ts. Pure module for node --test.

/** StubHub's event id from one of its URLs (".../event/107678728/") or our slug ("...-sh107678728"). */
export function stubhubEventId(value: string | null | undefined): string | null {
  if (!value) return null
  const m = value.match(/\/event\/(\d+)/) ?? value.match(/-sh(\d+)$/)
  return m ? m[1] : null
}
