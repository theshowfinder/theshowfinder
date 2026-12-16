// Festive season switch (Chris, 16 Dec 2026: "a Christmas section at the top for this week ... festive feel to the site,
// some snow falling"). Everything festive turns itself off after FESTIVE_UNTIL, so nothing needs undoing in January.
// Change these two dates for next year. Pure.

/** First and last UK day (inclusive) the festive look is on. */
export const FESTIVE_FROM = '2026-12-14'
export const FESTIVE_UNTIL = '2026-12-28'

/** Today's date in London as YYYY-MM-DD. */
function londonDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

export function isFestiveSeason(now: Date = new Date(), from = FESTIVE_FROM, until = FESTIVE_UNTIL): boolean {
  const day = londonDay(now)
  return day >= from && day <= until
}

/** One card per show: pantos and Nutcrackers have many performances a week. Keeps the first (the caller's order). */
export function onePerShow<T extends { title: string; venue_id?: string | null; venue_name?: string | null }>(events: T[]): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const e of events) {
    const key = `${e.title.toLowerCase().replace(/\s*[-–|:(].*$/, '').replace(/[^a-z0-9]+/g, '')}|${e.venue_id ?? e.venue_name ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(e)
  }
  return out
}
