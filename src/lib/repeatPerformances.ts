// Long-running shows (West End runs, attractions, dining experiences) are listed
// once per performance: ~10,000 of our ~22,000 upcoming event URLs belong to
// about 200 such shows. Pages that differ only by date waste Google's crawl on
// a young site and make our best pages harder to find, so only the soonest few
// performances of each show are indexed. The rest stay live for visitors
// (and link on to the show page) but are kept out of the index and sitemap.
//
// No imports so `node --test` runs it directly.

export const REPEAT_KEEP = 5

export interface PerformanceRow {
  slug: string
  title: string
  venue_id: string | null
  start_date: string
}

/** Same show = same title at the same venue, spelled exactly the same: the event page asks the database for equal titles. */
export function repeatKey(title: string, venueId: string | null): string {
  return `${title}|${venueId ?? ''}`
}

/** For each performance, how many of the same show come strictly before it (what the event page counts too). */
export function earlierPerformanceCounts(rows: PerformanceRow[]): Map<string, number> {
  const groups = new Map<string, PerformanceRow[]>()
  for (const r of rows) {
    if (!r.venue_id) continue
    const k = repeatKey(r.title, r.venue_id)
    const list = groups.get(k)
    if (list) list.push(r); else groups.set(k, [r])
  }
  const out = new Map<string, number>()
  for (const list of groups.values()) {
    list.sort((a, b) => a.start_date.localeCompare(b.start_date))
    let before = 0
    list.forEach((r, i) => { if (i > 0 && list[i - 1].start_date < r.start_date) before = i; out.set(r.slug, before) })
  }
  return out
}

/** True when this many earlier performances of the same show are still to come. */
export function isRepeatPerformance(earlierPerformances: number, keep = REPEAT_KEEP): boolean {
  return earlierPerformances >= keep
}
