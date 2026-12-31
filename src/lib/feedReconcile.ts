// Turns one read of one feed into a list of changes, without making any (Stage 3, 31 Dec 2026). Pure module.
// Every importer is to go through this, so that: the seller's id decides update or insert; one offer belongs to exactly
// one performance; a read that failed part-way says nothing about what it did not reach; and running it again, or
// again after stopping half-way, changes nothing more.
import { londonDay, londonStartMinutes, sameBuilding, comparePerformance, isFixture, refKey, saysTwoShows, titleRelation, type Listing, type ProviderRef } from './performanceIdentity.ts'
import { decideStatus, type Said, type StatusClaim } from './sourceAuthority.ts'
import { OTHER_PERFORMANCE_MINUTES } from './venueFamily.ts'

export interface FeedRow extends Listing { ref: ProviderRef; url: string; cancelled?: boolean }
/** A page we hold. `offers`: the seller ids already on it. */
export interface HeldPerformance extends Listing { id: string; offers: Array<{ ref: ProviderRef; url: string }>; status: 'live' | 'cancelled' | 'postponed' | 'unlisted'; claims?: StatusClaim[] }
export interface FeedRead {
  rows: FeedRow[]
  /** The whole feed was read without an error. Only then does a missing row mean "no longer listed". */
  complete: boolean
}
export type Change =
  | { kind: 'update'; id: string; row: FeedRow; fields: Array<'title' | 'start' | 'url'> }
  | { kind: 'attach'; id: string; row: FeedRow; why: string }
  | { kind: 'create'; row: FeedRow }
  | { kind: 'review'; row: FeedRow; ids: string[]; why: string }
  | { kind: 'say-cancelled'; id: string; row: FeedRow }
  | { kind: 'say-live'; id: string; row: FeedRow }   // back in the feed after being unlisted
  | { kind: 'say-absent'; id: string; ref: ProviderRef }
export interface FeedPlan { changes: Change[]; unchanged: number; problems: string[] }

/** Feeds under this share of what we hold are treated as broken, whatever they claim. */
export const MIN_FEED_SHARE = 0.7

/** Whether one source lists two or more performances of this show at this venue on this day. */
export function hasSeveral(row: Listing, sameDay: Listing[]): boolean {
  const times = new Map<string, number[]>()
  for (const l of [row, ...sameDay]) {
    const m = londonStartMinutes(l.start)
    if (!l.ref || m === null || l !== row && (['unrelated', 'conflict'].includes(titleRelation(row.title, l.title, `${row.venue.city} ${row.venue.name}`)) || !sameBuilding(row.venue, l.venue))) continue
    const t = times.get(l.ref.provider) ?? []
    if (t.some(x => Math.abs(x - m) > OTHER_PERFORMANCE_MINUTES)) return true
    times.set(l.ref.provider, [...t, m])
  }
  return false
}

/** The same two sides at the same ground within 5 days: nearly always one match that moved. */
function sameMatchNearby(row: FeedRow, byDay: Map<string, HeldPerformance[]>): HeldPerformance | null {
  for (let d = -5; d <= 5; d++) {
    const day = londonDay(new Date(Date.parse(row.start) + d * 86_400_000).toISOString())
    const hit = (byDay.get(day) ?? []).find(h => isFixture(h.title) && !saysTwoShows(row.title, h.title) && ['equal', 'contained'].includes(titleRelation(row.title, h.title, `${row.venue.city} ${row.venue.name}`)) && sameBuilding(row.venue, h.venue))
    if (hit) return hit
  }
  return null
}

const lastSaid = (h: HeldPerformance, p: ProviderRef['provider']): Said | undefined => h.claims?.filter(c => c.source === p).sort((a, b) => a.at.localeCompare(b.at)).at(-1)?.said

/**
 * What the pages look like once changes are written. The one description of what each change means: a database writer
 * has to end up with the same thing. Pass part of a plan to get the state an interrupted run leaves behind.
 */
export function applyChanges(held: HeldPerformance[], changes: Change[], at: string): HeldPerformance[] {
  const out = new Map(held.map(h => [h.id, { ...h, offers: h.offers.map(o => ({ ...o })), claims: [...(h.claims ?? [])] }]))
  const says = (id: string, source: ProviderRef['provider'], said: Said) => { const h = out.get(id)!; h.claims.push({ source, said, at }); h.status = decideStatus(h.claims).status }
  for (const c of changes) {
    if (c.kind === 'review') continue
    if (c.kind === 'create') { const id = `new:${refKey(c.row.ref)}`; out.set(id, { ...c.row, id, offers: [{ ref: c.row.ref, url: c.row.url }], status: 'live', claims: [{ source: c.row.ref.provider, said: 'live', at }] }); continue }
    if (c.kind === 'say-absent') { says(c.id, c.ref.provider, 'absent'); continue }
    if (c.kind === 'say-cancelled') { says(c.id, c.row.ref.provider, 'cancelled'); continue }
    if (c.kind === 'say-live') { says(c.id, c.row.ref.provider, 'live'); continue }
    const h = out.get(c.id)!
    if (c.kind === 'attach') { h.offers.push({ ref: c.row.ref, url: c.row.url }); says(c.id, c.row.ref.provider, 'live'); continue }
    if (c.fields.includes('title')) h.title = c.row.title
    if (c.fields.includes('start')) h.start = c.row.start
    if (c.fields.includes('url')) h.offers.find(o => refKey(o.ref) === refKey(c.row.ref))!.url = c.row.url
  }
  return [...out.values()]
}

export function reconcileFeed(provider: ProviderRef['provider'], read: FeedRead, held: HeldPerformance[]): FeedPlan {
  const plan: FeedPlan = { changes: [], unchanged: 0, problems: [] }
  const byRef = new Map<string, HeldPerformance>(), byDay = new Map<string, HeldPerformance[]>()
  for (const h of held) {
    for (const o of h.offers) byRef.set(refKey(o.ref), h)
    const day = londonDay(h.start); if (byDay.has(day)) byDay.get(day)!.push(h); else byDay.set(day, [h])
  }
  // The same answer whatever order the feed comes in.
  const rows = [...new Map(read.rows.map(r => [refKey(r.ref), r])).values()].sort((a, b) => a.start.localeCompare(b.start) || refKey(a.ref).localeCompare(refKey(b.ref)))
  if (rows.length < read.rows.length) plan.problems.push(`${read.rows.length - rows.length} rows repeat an id already in the feed`)
  const rowsByDay = new Map<string, FeedRow[]>()
  for (const r of rows) { const d = londonDay(r.start); rowsByDay.set(d, [...(rowsByDay.get(d) ?? []), r]) }
  // One offer per seller per page: two rows that both fit one page are two performances, or a question.
  const taken = new Map<string, string>()
  for (const h of held) for (const o of h.offers) if (o.ref.provider === provider) taken.set(h.id, refKey(o.ref))
  for (const row of rows) {
    const mine = byRef.get(refKey(row.ref))
    if (mine) {
      const said = lastSaid(mine, provider)
      if (row.cancelled) { if (said !== 'cancelled') plan.changes.push({ kind: 'say-cancelled', id: mine.id, row }); else plan.unchanged++; continue }
      const offer = mine.offers.find(o => refKey(o.ref) === refKey(row.ref))!
      // Only the page's own source moves its title and date; another seller's offer just has to still fit.
      const own = mine.ref && refKey(mine.ref) === refKey(row.ref)
      const fields = [...(own && mine.title !== row.title ? ['title' as const] : []), ...(own && Date.parse(mine.start) !== Date.parse(row.start) ? ['start' as const] : []), ...(offer.url !== row.url ? ['url' as const] : [])]
      if (!own) {
        const v = comparePerformance({ ...row, ref: null }, { ...mine, ref: null }, { several: true })
        // The building is not asked again: sellers name one hall many ways and this link was accepted once.
        if (/^another (day|performance)|say two shows/.test(v.why)) { plan.changes.push({ kind: 'review', row, ids: [mine.id], why: `on a page it does not fit: ${v.why}` }); continue }
      }
      const back = !!said && said !== 'live'
      if (back) plan.changes.push({ kind: 'say-live', id: mine.id, row })
      if (fields.length) plan.changes.push({ kind: 'update', id: mine.id, row, fields }); else if (!back) plan.unchanged++
      continue
    }
    if (row.cancelled) { plan.unchanged++; continue }   // never held, and off: nothing to list
    const sameDay = byDay.get(londonDay(row.start)) ?? []
    const several = hasSeveral(row, [...sameDay, ...(rowsByDay.get(londonDay(row.start)) ?? []).filter(r => r !== row)])
    const verdicts = sameDay.map(h => ({ h, v: comparePerformance(row, h, { several }) }))
    const fits = verdicts.filter(x => x.v.verdict === 'same'), maybe = verdicts.filter(x => x.v.verdict === 'uncertain')
    const free = fits.filter(x => !taken.has(x.h.id))
    // A page that is cancelled still answers for its performance: the offer is not attached and no second page is made.
    const off = fits.find(x => x.h.status === 'cancelled' || x.h.status === 'postponed')
    if (off) { plan.changes.push({ kind: 'review', row, ids: [off.h.id], why: `we hold this performance as ${off.h.status}` }); continue }
    if (free.length === 1) { taken.set(free[0].h.id, refKey(row.ref)); plan.changes.push({ kind: 'attach', id: free[0].h.id, row, why: free[0].v.why }); continue }
    if (free.length > 1) { plan.changes.push({ kind: 'review', row, ids: free.map(f => f.h.id), why: 'fits more than one page' }); continue }
    if (fits.length) { plan.changes.push({ kind: 'review', row, ids: fits.map(f => f.h.id), why: 'this seller already has an offer on that page' }); continue }
    if (maybe.length) { plan.changes.push({ kind: 'review', row, ids: maybe.map(m => m.h.id), why: maybe[0].v.why }); continue }
    const moved = isFixture(row.title) ? sameMatchNearby(row, byDay) : null
    if (moved) { plan.changes.push({ kind: 'review', row, ids: [moved.id], why: `the same match is listed on ${londonDay(moved.start)}: moved, or another match?` }); continue }
    plan.changes.push({ kind: 'create', row })
    const day = londonDay(row.start), made: HeldPerformance = { ...row, id: `new:${refKey(row.ref)}`, offers: [{ ref: row.ref, url: row.url }], status: 'live' }
    if (byDay.has(day)) byDay.get(day)!.push(made); else byDay.set(day, [made])
    taken.set(`new:${refKey(row.ref)}`, refKey(row.ref))
  }
  const inFeed = new Set(rows.map(r => refKey(r.ref)))
  const ours = held.flatMap(h => h.offers.filter(o => o.ref.provider === provider).map(o => ({ h, o })))
  if (!read.complete) plan.problems.push('the feed was not read to the end: nothing said about rows it did not reach')
  else if (ours.length > 20 && rows.length < ours.length * MIN_FEED_SHARE) plan.problems.push(`the feed has ${rows.length} rows against ${ours.length} held: treated as broken, nothing marked absent`)
  else for (const { h, o } of ours) if (!inFeed.has(refKey(o.ref)) && !['absent', 'cancelled', 'postponed'].includes(lastSaid(h, provider) ?? '')) plan.changes.push({ kind: 'say-absent', id: h.id, ref: o.ref })
  return plan
}
