// Doors and show times from two listings of one show (23 Dec 2026, Geoff's report: We Saw That in Brighton listed at
// 18:30 by Ticketmaster and 19:30 by the council feed). Two times 15 minutes to 2 hours apart on the same day for the
// same show are its doors time and its start time: the earlier is doors, the later the start. Pure module.

export interface TimePair { doors: string; start: string }

export function doorsAndStart(aISO: string, bISO: string): TimePair | null {
  const a = Date.parse(aISO), b = Date.parse(bISO)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  const gap = Math.abs(a - b) / 60_000
  if (gap < 15 || gap > 120) return null
  return a < b ? { doors: new Date(a).toISOString(), start: new Date(b).toISOString() } : { doors: new Date(b).toISOString(), start: new Date(a).toISOString() }
}
