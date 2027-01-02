// Turns one read of one source into a list of changes, without making any (Stage 3, 31 Dec 2026; corrected after
// independent review). Pure module. Every importer is to go through this, so that: the seller's id decides update or
// insert; one offer belongs to exactly one performance; a read speaks only for the source and productions it really
// covered; and running it again, or again after stopping half-way, changes nothing more.
import { comparePerformance, isFixture, isMatch, londonDay, londonStartMinutes, NEAR_DUPLICATE_MINUTES, placeOn, refKey, sameBuilding, saysTwoShows, titleRelation, type Listing, type Provider, type ProviderRef } from './performanceIdentity.ts'
import { AUTHORITY, decideStatus, type Said, type StatusClaim } from './sourceAuthority.ts'

type Stated = 'live' | 'sold_out' | 'cancelled' | 'postponed'
/** production: the source's own id for the show or run, so one show's failed read is not mistaken for an empty one. */
export interface FeedRow extends Listing { ref: ProviderRef; url: string; production?: string; said?: Stated; sourceAt?: string }
export interface Offer { ref: ProviderRef; url: string; production?: string }
/** A page we hold. `offers`: the seller ids already on it. */
export interface HeldPerformance extends Listing { id: string; offers: Offer[]; status: Stated | 'unlisted' | 'unknown'; claims?: StatusClaim[]; review?: boolean }
export interface FeedRead {
  provider: Provider
  /** The one client this read is about. Rows of any other are refused. */
  source: string
  rows: FeedRow[]
  /** What was asked for: everything the source has, or only these productions. */
  covers: 'all' | { productions: string[] }
  /** What could not be read. production null: the failure could hide anything, so nothing is known to be missing. */
  failed: Array<{ production: string | null; why: string }>
  via: 'direct' | 'feed'
}
export type Change =
  | { kind: 'update'; id: string; row: FeedRow; fields: Array<'title' | 'start' | 'url'> }
  | { kind: 'attach'; id: string; row: FeedRow; why: string }
  | { kind: 'create'; row: FeedRow }
  | { kind: 'review'; row: FeedRow; ids: string[]; why: string }
  /** Another page holds the same performance, and a higher source spoke about it there: this copy takes that over. */
  | { kind: 'follow'; id: string; of: string; claim: StatusClaim; why: string }
  | { kind: 'say'; id: string; ref: ProviderRef; said: Stated | 'absent'; sourceAt?: string }
export interface FeedPlan {
  changes: Change[]
  unchanged: number
  /** Links kept because they were accepted before, though the two times differ and nothing says one is the doors. */
  unproven: number
  problems: string[]
  /** The read held too little of what we have to be believed. Nothing in it is acted on, and the run is not "ok". */
  rejected: boolean
}

/** Reads under this share of what we hold for that source are treated as broken, whatever they claim. */
export const MIN_FEED_SHARE = 0.7

/** Whether one source lists two or more performances of this show at this venue on this day. */
export function hasSeveral(row: Listing, sameDay: Listing[]): boolean {
  const times = new Map<string, number[]>()
  for (const l of [row, ...sameDay]) {
    const m = londonStartMinutes(l.start)
    if (!l.ref || m === null || l !== row && (['unrelated', 'conflict'].includes(titleRelation(row.title, l.title, `${row.venue.city} ${row.venue.name}`)) || !sameBuilding(row.venue, l.venue))) continue
    const k = `${l.ref.provider}/${l.ref.source}`, t = times.get(k) ?? []
    if (t.some(x => Math.abs(x - m) >= NEAR_DUPLICATE_MINUTES)) return true
    times.set(k, [...t, m])
  }
  return false
}

/** The same two sides at the same ground within 5 days: nearly always one match that moved. */
function sameMatchNearby(row: FeedRow, byDay: Map<string, HeldPerformance[]>): HeldPerformance | null {
  for (let d = -5; d <= 5; d++) {
    const day = londonDay(new Date(Date.parse(row.start) + d * 86_400_000).toISOString())
    const hit = (byDay.get(day) ?? []).find(h => isFixture(h.title, true) && !saysTwoShows(row.title, h.title) && ['equal', 'contained'].includes(titleRelation(row.title, h.title, `${row.venue.city} ${row.venue.name}`)) && sameBuilding(row.venue, h.venue))
    if (hit) return hit
  }
  return null
}

/** What this very offer last said, ignoring reads that failed. */
const lastSaid = (h: HeldPerformance, ref: ProviderRef): Said | undefined => h.claims?.filter(c => c.from === refKey(ref) && c.said !== 'unknown').at(-1)?.said

/**
 * What the pages look like once changes are written. The one description of what each change means: a database writer
 * has to end up with the same thing. Pass part of a plan to get the state an interrupted run leaves behind.
 */
export function applyChanges(held: HeldPerformance[], changes: Change[], at: string, via: 'direct' | 'feed' = 'feed'): HeldPerformance[] {
  const out = new Map(held.map(h => [h.id, { ...h, offers: h.offers.map(o => ({ ...o })), claims: [...(h.claims ?? [])] }]))
  const says = (id: string, ref: ProviderRef, said: Said, sourceAt?: string) => {
    const h = out.get(id)!
    h.claims.push({ source: ref.provider, from: refKey(ref), said, since: at, via, ...(sourceAt ? { sourceAt } : {}) })
    const d = decideStatus(h.claims)
    h.status = d.status; h.review = d.review
  }
  for (const c of changes) {
    if (c.kind === 'review') continue
    if (c.kind === 'follow') { const h = out.get(c.id)!; h.claims.push(c.claim); const d = decideStatus(h.claims); h.status = d.status; h.review = d.review; continue }
    if (c.kind === 'say') { says(c.id, c.ref, c.said, c.sourceAt); continue }
    const offer: Offer = { ref: c.row.ref, url: c.row.url, ...(c.row.production ? { production: c.row.production } : {}) }
    if (c.kind === 'create') {
      const id = `new:${refKey(c.row.ref)}`
      out.set(id, { ...c.row, id, offers: [offer], status: 'unknown', claims: [] })
      says(id, c.row.ref, c.row.said ?? 'live', c.row.sourceAt); continue
    }
    const h = out.get(c.id)!
    if (c.kind === 'attach') { h.offers.push(offer); says(c.id, c.row.ref, c.row.said ?? 'live', c.row.sourceAt); continue }
    if (c.fields.includes('title')) h.title = c.row.title
    if (c.fields.includes('start')) h.start = c.row.start
    if (c.fields.includes('url')) h.offers.find(o => refKey(o.ref) === refKey(c.row.ref))!.url = c.row.url
  }
  return [...out.values()]
}

/** Why a read is too small to believe, or null. Only for what it asked for and did not report as failed. */
function tooSmall(read: FeedRead, own: FeedRow[], held: HeldPerformance[], mineOnly: (r: ProviderRef) => boolean): string | null {
  if (read.failed.length) return null   // says itself that it is partial: its rows count, its silences do not
  const covered = read.covers === 'all' ? null : new Set(read.covers.productions), got = new Set(own.map(r => refKey(r.ref)))
  const due = held.flatMap(h => h.offers).filter(o => mineOnly(o.ref) && (!covered || (!!o.production && covered.has(o.production))))
  const present = due.filter(o => got.has(refKey(o.ref))).length
  return due.length > 20 && present < due.length * MIN_FEED_SHARE ? `only ${present} of ${due.length} held offers are in the read` : null
}

const isOff = (s: string) => s === 'cancelled' || s === 'postponed'
/**
 * The same performance on another of our pages, cancelled there by a higher source (or put back after that). A resale
 * feed that still carries the show is no reason for its own copy to stay on sale: Hear'Say & Liberty X, 2027, was
 * cancelled by Ticketmaster on every date while four StubHub copies went on selling.
 */
function sister(mine: HeldPerformance, sameDay: HeldPerformance[]): { change?: Change; ask?: { ids: string[]; why: string } } {
  const same = sameDay.filter(h => h !== mine && comparePerformance({ ...h, ref: null }, { ...mine, ref: null }, { several: false }).verdict === 'same')
  const rank = Math.max(0, ...mine.offers.map(o => AUTHORITY[o.ref.provider]))
  const last = (h: HeldPerformance) => (h.claims ?? []).filter(c => c.said !== 'unknown' && c.said !== 'absent' && AUTHORITY[c.source] > rank).sort((a, b) => a.since.localeCompare(b.since)).at(-1)
  for (const h of same) {
    const c = last(h), had = (mine.claims ?? []).filter(x => x.from === c?.from).at(-1)
    if (c && had && had.said !== c.said && h.status === (isOff(c.said) ? c.said : h.status)) return { change: { kind: 'follow', id: mine.id, of: h.id, claim: c, why: `its other page now says ${c.said}` } }
  }
  if (isOff(mine.status)) return {}
  const off = same.find(h => isOff(h.status))
  // A seller sometimes cancels one listing and opens another for the same night: then the show is on.
  if (!off || same.some(h => !isOff(h.status) && h.offers.some(o => AUTHORITY[o.ref.provider] > rank))) return {}
  const c = last(off)
  return c && isOff(c.said) ? { change: { kind: 'follow', id: mine.id, of: off.id, claim: c, why: `${c.source} ${c.said} this performance on another page` } }
    : { ask: { ids: [mine.id, off.id], why: `another page holds this performance as ${off.status}, with no record of who said so` } }
}

export function reconcileFeed(read: FeedRead, held: HeldPerformance[]): FeedPlan {
  const plan: FeedPlan = { changes: [], unchanged: 0, unproven: 0, problems: [], rejected: false }
  const mineOnly = (ref: ProviderRef) => ref.provider === read.provider && ref.source === read.source
  const byRef = new Map<string, HeldPerformance>(), byDay = new Map<string, HeldPerformance[]>()
  // One id on several of our pages: which of them is the performance is not ours to pick. Every one goes to a person.
  const onPages = new Map<string, HeldPerformance[]>()
  for (const h of held) {
    for (const o of h.offers) {
      byRef.set(refKey(o.ref), h)
      if (mineOnly(o.ref)) { const k = refKey(o.ref), l = onPages.get(k) ?? []; if (!l.includes(h)) onPages.set(k, [...l, h]) }
    }
    const day = londonDay(h.start); if (byDay.has(day)) byDay.get(day)!.push(h); else byDay.set(day, [h])
  }
  const own = read.rows.filter(r => mineOnly(r.ref))
  if (own.length < read.rows.length) plan.problems.push(`${read.rows.length - own.length} rows belong to another source and were refused`)
  // The same answer whatever order the feed comes in.
  const rows = [...new Map(own.map(r => [refKey(r.ref), r])).values()].sort((a, b) => a.start.localeCompare(b.start) || refKey(a.ref).localeCompare(refKey(b.ref)))
  if (rows.length < own.length) plan.problems.push(`${own.length - rows.length} rows repeat an id already in the feed`)
  // The same id twice with different facts: the last one read used to win. Neither is believed.
  const facts = (r: FeedRow) => JSON.stringify([r.title, Date.parse(r.start), r.venue.id ?? null, r.venue.name, r.venue.city ?? null, r.said ?? 'live', r.url])
  const told = new Map<string, Set<string>>()
  for (const r of own) { const k = refKey(r.ref); told.set(k, (told.get(k) ?? new Set()).add(facts(r))) }
  const conflicting = (r: FeedRow) => told.get(refKey(r.ref))!.size > 1
  const rowsByDay = new Map<string, FeedRow[]>()
  for (const r of rows) { const d = londonDay(r.start); rowsByDay.set(d, [...(rowsByDay.get(d) ?? []), r]) }
  // One offer per source per page: two rows that both fit one page are two performances, or a question.
  const taken = new Set<string>(held.filter(h => h.offers.some(o => mineOnly(o.ref))).map(h => h.id))
  if (tooSmall(read, own, held, mineOnly)) {
    plan.rejected = true
    plan.problems.push(`${tooSmall(read, own, held, mineOnly)}: treated as broken, nothing in it is used`)
    return plan
  }
  for (const row of rows) {
    const said = row.said ?? 'live', mine = byRef.get(refKey(row.ref)), pages = onPages.get(refKey(row.ref)) ?? []
    if (conflicting(row)) { plan.changes.push({ kind: 'review', row, ids: pages.map(p => p.id), why: 'the source gives this id twice, with different details' }); continue }
    if (pages.length > 1) { plan.changes.push({ kind: 'review', row, ids: pages.map(p => p.id).sort(), why: `one seller id is on ${pages.length} of our pages` }); continue }
    if (mine) {
      const other = said === 'live' || said === 'sold_out' ? sister(mine, byDay.get(londonDay(mine.start)) ?? []) : {}
      if (other.change) plan.changes.push(other.change)
      if (other.ask) { plan.changes.push({ kind: 'review', row, ...other.ask }); continue }
      const news = (lastSaid(mine, row.ref) ?? 'live') !== said
      if (news) plan.changes.push({ kind: 'say', id: mine.id, ref: row.ref, said, ...(row.sourceAt ? { sourceAt: row.sourceAt } : {}) })
      if (said === 'cancelled') { if (!news) plan.unchanged++; continue }
      const offer = mine.offers.find(o => refKey(o.ref) === refKey(row.ref))!
      // Only the page's own source moves its title and date; another seller's offer just has to still fit.
      const isOwn = !!mine.ref && refKey(mine.ref) === refKey(row.ref)
      const fields = [...(isOwn && mine.title !== row.title ? ['title' as const] : []), ...(isOwn && Date.parse(mine.start) !== Date.parse(row.start) ? ['start' as const] : []), ...(offer.url !== row.url ? ['url' as const] : [])]
      if (!isOwn) {
        const v = comparePerformance({ ...row, ref: null }, { ...mine, ref: null }, { several: true })
        // The building is not asked again: sellers name one hall many ways and this link was accepted once.
        if (/^another (day|performance)|say two shows/.test(v.why)) { plan.changes.push({ kind: 'review', row, ids: [mine.id], why: `on a page it does not fit: ${v.why}` }); continue }
        if (/nothing says one is the doors/.test(v.why)) plan.unproven++
      }
      if (fields.length) plan.changes.push({ kind: 'update', id: mine.id, row, fields }); else if (!news && !other.change) plan.unchanged++
      continue
    }
    if (said === 'cancelled') { plan.unchanged++; continue }   // never held, and off: nothing to list
    const sameDay = byDay.get(londonDay(row.start)) ?? []
    const several = hasSeveral(row, [...sameDay, ...(rowsByDay.get(londonDay(row.start)) ?? []).filter(r => r !== row)])
    const p = placeOn(row, sameDay, { several })
    const ask = (why: string, pages: HeldPerformance[]) => plan.changes.push({ kind: 'review', row, ids: pages.map(x => x.id), why })
    // A page that is off still answers for its performance: the offer is not attached and no second page is made.
    const off = p.ids.find(x => ['cancelled', 'postponed', 'unlisted', 'unknown'].includes(x.status))
    if (off && p.verdict !== 'none') { ask(`we hold this performance as ${off.status}`, [off]); continue }
    if (p.page && taken.has(p.page.id)) { ask('this seller already has an offer on that page', [p.page]); continue }
    if (p.page) { taken.add(p.page.id); plan.changes.push({ kind: 'attach', id: p.page.id, row, why: p.why }); continue }
    if (p.verdict === 'uncertain') { ask(p.why, p.ids); continue }
    const moved = isMatch(row) ? sameMatchNearby(row, byDay) : null
    if (moved) { ask(`the same match is listed on ${londonDay(moved.start)}: moved, or another match?`, [moved]); continue }
    plan.changes.push({ kind: 'create', row })
    const day = londonDay(row.start), made: HeldPerformance = { ...row, id: `new:${refKey(row.ref)}`, offers: [{ ref: row.ref, url: row.url }], status: said }
    if (byDay.has(day)) byDay.get(day)!.push(made); else byDay.set(day, [made])
    taken.add(made.id)
  }

  // Silence. Only about offers of THIS source, in productions this read asked for and got.
  const inFeed = new Set(rows.map(r => refKey(r.ref)))
  const covered = read.covers === 'all' ? null : new Set(read.covers.productions)
  const failed = new Set(read.failed.map(f => f.production))
  const ours = held.flatMap(h => h.offers.filter(o => mineOnly(o.ref)).map(o => ({ h, o }))).filter(({ o }) => !covered || (!!o.production && covered.has(o.production)))
  for (const f of read.failed) plan.problems.push(`${f.production ?? 'the source'} could not be read (${f.why}): nothing said about what it holds`)
  if (failed.has(null)) return plan
  const heard = ours.filter(({ o }) => o.production ? !failed.has(o.production) : failed.size === 0)
  if (heard.length < ours.length && failed.size) plan.problems.push(`${ours.length - heard.length} offers may belong to what failed: left as they are`)
  for (const { h, o } of heard) if (!inFeed.has(refKey(o.ref)) && onPages.get(refKey(o.ref))!.length === 1 && !['absent', 'cancelled', 'postponed'].includes(lastSaid(h, o.ref) ?? '')) plan.changes.push({ kind: 'say', id: h.id, ref: o.ref, said: 'absent' })
  return plan
}

/** What a job must record about a run. "ok" is only for a full read with every change written. */
export interface RunRecord { provider: Provider; source: string; read: 'complete' | 'partial' | 'failed'; rows: number; readFailures: FeedRead['failed']; planned: number; written: number; writeFailures: Array<{ id: string; why: string }>; notAttempted: number; forReview: number; outcome: 'ok' | 'partial' | 'failed' }
export function recordRun(read: FeedRead, plan: FeedPlan, wrote: { written: number; failed: Array<{ id: string; why: string }> }): RunRecord {
  const planned = plan.changes.filter(c => c.kind !== 'review').length, notAttempted = planned - wrote.written - wrote.failed.length
  const state = plan.rejected || (read.failed.some(f => f.production === null) && !read.rows.length) ? 'failed' : read.failed.length ? 'partial' : 'complete'
  return { provider: read.provider, source: read.source, read: state, rows: read.rows.length, readFailures: read.failed, planned, written: wrote.written, writeFailures: wrote.failed, notAttempted, forReview: plan.changes.length - planned,
    outcome: state === 'failed' ? 'failed' : state === 'complete' && !wrote.failed.length && notAttempted === 0 ? 'ok' : 'partial' }
}
