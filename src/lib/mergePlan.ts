// Which pages the nightly merge may join, and which it must ask about. One planner for the merge job and the facts check,
// on the shared rules (performanceIdentity.ts): a page goes into another only when both are certainly the same performance.
// Everything else is a question for a person. Pure module: eventMerge.ts loads and writes, scripts/stage3/merge-replay.ts
// runs exactly this on a saved snapshot.
import { isExtraTitle, isPackageOrClassTitle } from './eventTitles.ts'
import { multiDayStem } from './multiDay.ts'
import { londonDay, londonStartMinutes, productOf, sameBuilding, titleRelation, type Listing } from './performanceIdentity.ts'
import { LATE_MINUTES } from './feedReconcile.ts'
import { planDuplicates, sourceOf, type SnapEvent } from './repairPlan.ts'
import { AUTHORITY } from './sourceAuthority.ts'

/** What the planner needs to know about a page beyond the shared listing. */
export interface PlanEvent extends SnapEvent {
  tickets_url?: string | null
  created_at?: string | null
  /** How many sellers' links are on it. */
  sellers?: number
  /** How many pages were folded into it before: their addresses lead here. */
  folded?: number
  /** Someone said it is off (details.status_said). */
  said?: { by: string } | null
}
export type FoldRule = 'same performance' | 'extra' | 'relisted'
/** drop goes into keep: its address leads there from then on. */
export interface Fold { rule: FoldRule; drop: string; keep: string; why: string }
export interface MergeQuestion { ids: string[]; keep: string; why: string }
export interface MergePlan {
  folds: Fold[]
  questions: MergeQuestion[]
  /** Extras (hotel bundles, parking) whose show is not listed, or could be one of several: left as they are. */
  extrasLeft: number
  /** Joins a person has ruled out before. */
  ruledOut: number
}

const LIVE = new Set(['upcoming', 'on_sale', 'sold_out'])
const pair = (a: string, b: string) => a < b ? `${a}|${b}` : `${b}|${a}`
const TM_MAIN_SITE = /^https?:\/\/(www\.)?ticketmaster\.(co\.uk|ie)\//i
/** Which page stays, when the source is equally good: the one others already lead to, Ticketmaster's own site over its copies,
 *  more sellers, then the older. The same answer every night, whatever order the rows come in. */
export const preferPage = (a: PlanEvent, b: PlanEvent): number =>
  (b.folded ?? 0) - (a.folded ?? 0) || Number(TM_MAIN_SITE.test(b.tickets_url ?? '')) - Number(TM_MAIN_SITE.test(a.tickets_url ?? ''))
  || (b.sellers ?? 0) - (a.sellers ?? 0) || (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id)

/**
 * `hides`: pages a person or the listings check took off the lists. They take no part: nothing goes into one, and it goes
 * nowhere. `ruledOut`: groups a person marked "not the same show"; no two of a group are ever joined, and a page alone in one
 * (an extra left listed) stays as it is. `evidence`: what the
 * sellers list, which shows when a day has two performances though we hold one page.
 */
export function planNightlyMerges(events: PlanEvent[], hides: Set<string>, ruledOut: string[][] = [], evidence: Listing[] = []): MergePlan {
  const plan: MergePlan = { folds: [], questions: [], extrasLeft: 0, ruledOut: 0 }
  const alone = new Set(ruledOut.filter(ids => ids.length === 1).flat()), no = new Set(ruledOut.flatMap(ids => ids.flatMap((a, i) => ids.slice(i + 1).map(b => pair(a, b)))))
  const open = events.filter(e => LIVE.has(e.status) && !e.merged_into && !hides.has(e.id))
  const byId = new Map(events.map(e => [e.id, e])), gone = new Set<string>()
  const fold = (f: Fold) => { if (no.has(pair(f.drop, f.keep))) { plan.ruledOut++; return } if (gone.has(f.drop) || gone.has(f.keep)) return; gone.add(f.drop); plan.folds.push(f) }

  // 1. One performance on two pages. Days of a festival share a page on purpose (multiDay.ts), and packages are no shows.
  const shows = open.filter(e => !e.is_addon && !isExtraTitle(e.title) && !isPackageOrClassTitle(e.title) && !multiDayStem(e.title))
  const groups = new Map<string, ReturnType<typeof planDuplicates>>()
  for (const r of planDuplicates(shows, new Map(), { prefer: preferPage, evidence })) groups.set(r.group!, [...(groups.get(r.group!) ?? []), r])
  for (const g of [...groups.values()]) {
    const keep = g[0].into!, ids = [keep, ...g.map(r => r.event!)]
    if (ids.some((a, i) => ids.slice(i + 1).some(b => no.has(pair(a, b))))) { plan.ruledOut++; continue }
    if (!ids.every((a, i) => ids.slice(i + 1).every(b => couldBeOne(byId.get(a)!, byId.get(b)!)))) continue
    const why = g.find(r => r.kind !== 'merge')?.why ?? doubt(ids.map(id => byId.get(id)!))
    if (why) plan.questions.push({ ids: ids.slice().sort(), keep, why })
    else for (const r of g) fold({ rule: 'same performance', drop: r.event!, keep, why: r.why })
  }

  // 2. Extras go with their show.
  const days = new Map<string, PlanEvent[]>()
  for (const e of shows) { const d = londonDay(e.start_date); days.set(d, [...(days.get(d) ?? []), e]) }
  for (const x of open.filter(e => isExtraTitle(e.title) && !alone.has(e.id)).sort((a, b) => a.id.localeCompare(b.id))) {
    const home = homeOf(x, days)
    if (home && !gone.has(home.id)) fold({ rule: 'extra', drop: x.id, keep: home.id, why: 'an extra sold with this show' }); else plan.extrasLeft++
  }

  // 3. A source that cancelled one listing and opened another for the same performance: the old address leads to the new one.
  const at = (e: PlanEvent) => `${e.title.toLowerCase().replace(/[^a-z0-9]/g, '')}|${e.venue.id}|${Date.parse(e.start_date)}`
  const live = new Map<string, PlanEvent[]>()
  for (const e of shows) if (e.venue.id && londonStartMinutes(e.start_date) !== null && !gone.has(e.id)) live.set(at(e), [...(live.get(at(e)) ?? []), e])
  for (const c of events) {
    if (c.status !== 'cancelled' || c.merged_into || hides.has(c.id)) continue
    const again = live.get(at(c)) ?? []
    // A resale or listings copy still on sale is no sign that the show is on again: only the source that cancelled it, or a
    // better one, can say so. And a person's word stands until a person changes it.
    if (again.length !== 1 || c.said?.by.startsWith('person/') || AUTHORITY[sourceOf(again[0].source)] < AUTHORITY[sourceOf(c.source)]) continue
    fold({ rule: 'relisted', drop: c.id, keep: again[0].id, why: 'cancelled and listed again by its own source or a better one' })
  }
  return plan
}

/** Two attractions side by side, each with its "Standard Experience" (the London Eye and Shrek's Adventure): not worth asking. */
const couldBeOne = (a: PlanEvent, b: PlanEvent) => !['postcode', 'coords'].includes(sameBuilding(a.venue, b.venue) ?? '') || titleRelation(a.title, b.title) !== 'conflict'

/** What makes a join that looks right a question all the same, when nobody is there to check it. */
function doubt(pages: PlanEvent[]): string | null {
  const starts = pages.map(e => londonStartMinutes(e.start_date))
  if (starts.some(t => t === null)) return 'one page gives no time: it could be any performance that day'
  if (starts.every(t => t! >= LATE_MINUTES)) return 'a start this late may only be a filler'
  return null
}

const DAY = 86_400_000
/** The one show an extra belongs to: the same building, its name before the extra's, on the day or the eve of it. */
function homeOf(x: PlanEvent, days: Map<string, PlanEvent[]>): PlanEvent | null {
  const act = x.title.split(/\s*[-–—|]\s+|:\s+/)[0], ofFestival = /\b20\d\d$/.test(act)   // "Camp Bestival 2027 - Backstage BYO" is one of its tickets, not the show
  // Camping and hotels are often dated the eve, or the first day, of what they are sold for.
  for (const away of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
    const there = (days.get(londonDay(new Date(Date.parse(x.start_date) + away * DAY).toISOString())) ?? [])
      .filter(m => ['venue', 'name'].includes(sameBuilding(m.venue, x.venue) ?? '') && productOf(m.title) === 'show' && ['equal', 'contained'].includes(titleRelation(act, m.title, `${m.venue.city} ${m.venue.name} ${x.venue.name}`)))
    if (!there.length) continue
    if (ofFestival && there.some(m => titleRelation(act, m.title) !== 'equal')) return null
    if (there.length === 1) return there[0]
    // Two performances that day: only its own start says which.
    const same = there.filter(m => away === 0 && Date.parse(m.start_date) === Date.parse(x.start_date))
    return same.length === 1 ? same[0] : null
  }
  return null
}
