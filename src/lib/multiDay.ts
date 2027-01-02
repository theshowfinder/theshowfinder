// Multi-day events (Chris, 21 Dec 2026: "Fold these onto one page and do the same for any similar listing").
// Ticketmaster and the other feeds list each day of a festival, test match or tournament as its own event
// ("Royal Ascot 2027 - Day 1" ... "Day 5", "Country to Country 2027 - Friday Day Ticket", "4 Day Pass"). Some even
// give every day the same date and time (Continental Cup Day 1-4, all "14 Jan 19:00"), which is wrong for days 2-4.
// Add-ons (camping, parking, transport: listingAddons.ts) are never part of a group: they have no page of their own.
// We show one page per event with the day tickets as options. The nightly facts check folds the days together
// (events.merged_into -> the page we keep); the event page lists the days. Pure module for node --test.

import { isListingAddon } from './listingAddons.ts'

// What marks a day or pass ticket, at the END of a title.
const DAY_TAIL = new RegExp(
  String.raw`(?:^|\s+|\s*[-–—:|(]\s*)(?:` + [
    String.raw`(?:practice\s+)?(?:day|night)\s*\d{1,2}\b.*`,                                   // Day 1, Night 2, Practice Day 3, Day 9 - Women's Semi-Finals
    String.raw`\d{1,2}\s*-?\s*day\s+(?:pass|ticket|tickets)\b.*`,                               // 4 Day Pass, 3 Day Ticket (not camping: an add-on)
    String.raw`(?:weekend|full\s+festival|festival|season)\s+(?:pass|ticket|tickets)\b.*`,      // Weekend Ticket
    String.raw`(?:mon|tues|wednes|thurs|fri|satur|sun)day\s+(?:day\s+)?(?:pass|ticket|tickets|only)\b.*`, // Friday Day Ticket
  ].join('|') + String.raw`)\s*\)?\s*$`,
  'i',
)

/** The event's name without its day/pass part, in the title's own casing; null when the title is not a day/pass ticket. */
export function multiDayStem(title: string): string | null {
  const m = title.match(DAY_TAIL)
  if (!m || m.index === undefined) return null
  const stem = title.slice(0, m.index).replace(/[\s\-–—:|(]+$/, '').trim()
  return stem.length >= 4 ? stem : null
}

/** The day/pass part, for the ticket option label: "Day 1", "Friday Day Ticket", "4 Day Pass". */
export function multiDayLabel(title: string): string {
  const stem = multiDayStem(title)
  if (!stem) return title
  return title.slice(stem.length).replace(/^[\s\-–—:|(]+/, '').replace(/\)\s*$/, '').replace(/\s+/g, ' ').trim() || title
}

const key = (stem: string) => stem.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export interface DayRow { id: string; title: string; venue_id: string | null; start_date: string; merged_into?: string | null; status?: string }

/** Days of one event: same name, same venue, all within 14 days. Two or more rows. */
export function groupMultiDay<T extends DayRow>(rows: T[]): T[][] {
  const byKey = new Map<string, T[]>()
  for (const r of rows) {
    const stem = multiDayStem(r.title)
    if (!stem || !r.venue_id || isListingAddon(r.title)) continue
    const k = `${key(stem)}|${r.venue_id}`
    if (!byKey.has(k)) byKey.set(k, [])
    byKey.get(k)!.push(r)
  }
  const out: T[][] = []
  for (const list of byKey.values()) {
    const sorted = [...list].sort((a, b) => a.start_date.localeCompare(b.start_date) || dayNumber(a.title) - dayNumber(b.title))
    // Split where there is a gap of more than 14 days (the same festival next year, a second test match).
    let cur: T[] = []
    for (const r of sorted) {
      if (cur.length && Date.parse(r.start_date) - Date.parse(cur[0].start_date) > 14 * 86_400_000) { if (cur.length > 1) out.push(cur); cur = [] }
      cur.push(r)
    }
    if (cur.length > 1) out.push(cur)
  }
  return out
}

function dayNumber(title: string): number {
  const m = multiDayLabel(title).match(/(?:day|night)\s*(\d{1,2})/i)
  return m ? Number(m[1]) : /pass|weekend|festival|season|\d\s*-?\s*day/i.test(multiDayLabel(title)) ? 0 : 50
}

/** A pass or multi-day ticket rather than one day. */
export const isPass = (title: string) => /\b(pass|weekend|full festival|season)\b|\d\s*-?\s*day\s+(ticket|pass)/i.test(multiDayLabel(title))

/** Whether the feed gave the days real, different dates (Continental Cup gave all four days one date and time). */
export function datesConfirmed(rows: Pick<DayRow, 'start_date' | 'title'>[]): boolean {
  const days = rows.filter(r => !isPass(r.title))
  return new Set(days.map(r => r.start_date)).size === days.length && days.length > 1
}

/** The page we keep: the first day still to come (Day 1 before Day 2 when the feed gave them one date); a pass only
 *  when nothing else is left. */
export function pickDayKeeper<T extends DayRow>(rows: T[], now = Date.now()): T | null {
  const upcoming = rows.filter(r => Date.parse(r.start_date) > now)
  if (!upcoming.length) return null
  const sorted = [...upcoming].sort((a, b) =>
    Number(isPass(a.title)) - Number(isPass(b.title)) || a.start_date.localeCompare(b.start_date) || dayNumber(a.title) - dayNumber(b.title))
  return sorted[0]
}

/** Order the day options on the page: by date, then day number, passes last. */
export function sortDayOptions<T extends Pick<DayRow, 'start_date' | 'title'>>(rows: T[]): T[] {
  return [...rows].sort((a, b) => Number(isPass(a.title)) - Number(isPass(b.title)) || a.start_date.localeCompare(b.start_date) || dayNumber(a.title) - dayNumber(b.title))
}

export interface FestivalPlan<T extends DayRow> { keep: T; fold: T[] }
/**
 * What the festival rule would change tonight. `settled`: pages a person merged, which stay where they were put. A page that
 * leads somewhere outside its own group is no part of it either.
 * Give it the days just gone and the ones called off as well: a day still to come that leads to one of those is the page now.
 * (Before 2 Jan 2027 they were left out, and the remaining days stayed behind the first one when it was over.)
 */
export function planFestivals<T extends DayRow>(rows: T[], settled: Set<string> = new Set(), now = Date.now()): FestivalPlan<T>[] {
  return groupMultiDay(rows.filter(r => !(r.merged_into && settled.has(r.id)))).flatMap(group => {
    const ids = new Set(group.map(g => g.id)), members = group.filter(g => !g.merged_into || ids.has(g.merged_into)), open = members.filter(m => Date.parse(m.start_date) > now && (!m.status || ['upcoming', 'on_sale', 'sold_out'].includes(m.status))), keep = pickDayKeeper(open, now)
    if (!keep) return []
    const fold = open.filter(m => m.id !== keep.id && m.merged_into !== keep.id)
    return fold.length || keep.merged_into ? [{ keep, fold }] : []
  })
}
