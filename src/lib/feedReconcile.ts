// Turns one read of one source into a list of changes, without making any (Stage 3, 31 Dec 2026; corrected after
// independent review). Pure module. Every importer is to go through this, so that: the seller's id decides update or
// insert; one offer belongs to exactly one performance; a read speaks only for the source and productions it really
// covered; and running it again, or again after stopping half-way, changes nothing more.
import { comparePerformance, isFixture, isMatch, londonDay, londonStartMinutes, NEAR_DUPLICATE_MINUTES, placeOn, productOf, refKey, sameBuilding, saysTwoShows, titleRelation, type Listing, type Placed, type Provider, type ProviderRef } from './performanceIdentity.ts'
import { multiDayStem } from './multiDay.ts'
import { AUTHORITY, decideStatus, type Said, type StatusClaim } from './sourceAuthority.ts'

type Stated = 'live' | 'sold_out' | 'cancelled' | 'postponed'
/** production: the source's own id for the show or run, so one show's failed read is not mistaken for an empty one. */
export interface FeedRow extends Listing { ref: ProviderRef; url: string; production?: string; said?: Stated; sourceAt?: string
  /** Why this row must never get a page of its own (a walking tour, no venue, last seen days ago). It may still be attached. */
  noPage?: string
  /** Whether its building is one we know the position of. False: a show with its name elsewhere in town may be this one,
   *  under another name for the building. Left out: buildings are told apart by name alone. */
  placeKnown?: boolean
  /** Why its start is in doubt (none given, or one this late with nothing to back it up): a person decides about a new page. */
  doubt?: string | null }
export interface Offer { ref: ProviderRef; url: string; production?: string }
/** A page we hold. `offers`: the seller ids already on it. */
export interface HeldPerformance extends Listing { id: string; offers: Offer[]; status: Stated | 'unlisted' | 'unknown'; claims?: StatusClaim[]; review?: boolean
  /** Our other listings folded into or grouped under this page: how they name the performance helps to find it. */
  copies?: Listing[]
  /** The start was set by hand, or is the league's own kick-off: no seller moves it. */
  startFixed?: boolean }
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
  /** days: a page made from this source follows it to another day, and keeps its title and its time otherwise. */
  follows?: 'all' | 'days'
}
export type Change =
  | { kind: 'update'; id: string; row: FeedRow; fields: Array<'title' | 'start' | 'url'> }
  | { kind: 'attach'; id: string; row: FeedRow; why: string }
  | { kind: 'create'; row: FeedRow }
  | { kind: 'review'; row: FeedRow; ids: string[]; why: string }
  /** Another page holds the same performance, and a higher source spoke about it there: this copy takes that over. */
  | { kind: 'follow'; id: string; of: string; claim: StatusClaim; why: string }
  | { kind: 'say'; id: string; ref: ProviderRef; said: Stated | 'absent'; sourceAt?: string }
  /** No page, and it must not get one. */
  | { kind: 'skip'; row: FeedRow; why: string }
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

const SHOWN = new Set(['live', 'sold_out'])
const pagesNear = (row: FeedRow, byDay: Map<string, HeldPerformance[]>, days: number) => Array.from({ length: days * 2 + 1 }, (_, i) => byDay.get(londonDay(new Date(Date.parse(row.start) + (i - days) * 86_400_000).toISOString())) ?? []).flat()
/** A day ticket for an event whose days share one page on purpose ("Ashes 2nd Test - Day 3", multiDay.ts). */
function sameEventOtherDay(row: FeedRow, byDay: Map<string, HeldPerformance[]>): HeldPerformance | undefined {
  const stem = multiDayStem(row.title)
  return stem === null ? undefined : pagesNear(row, byDay, 10).find(h => SHOWN.has(h.status) && sameBuilding(row.venue, h.venue) && [h.title, ...(h.copies ?? []).map(c => c.title)].some(t => ['equal', 'contained'].includes(titleRelation(stem, multiDayStem(t) ?? t, placeOf(row.venue, h.venue)))))
}
/**
 * Something else is on in that very building at about that time. Two rooms, or the same show under another name ("Roni Size"
 * and "New Forms 30th Anniversary"; "The Space Explorers Academy" and "Science Museum: The Live Stage Show"): not ours to
 * guess. Resale sites rename more, and give doors times.
 */
function sameSlot(row: FeedRow, sameDay: HeldPerformance[]): HeldPerformance | undefined {
  const at = londonStartMinutes(row.start), near = AUTHORITY[row.ref.provider] < AUTHORITY.see_tickets ? 90 : 45
  return sameDay.find(h => {
    const m = londonStartMinutes(h.start)
    if (!SHOWN.has(h.status) || at === null || m === null || productOf(h.title) !== 'show' || !['venue', 'name'].includes(sameBuilding(row.venue, h.venue) ?? '')) return false
    const gap = Math.abs(at - m)
    return gap <= near || gap <= 180 && isMatch(row) && isFixture(h.title, true) || gap < 75 && titleRelation(row.title, h.title, placeOf(row.venue, h.venue)) === 'equal'
  })
}
/** The same two sides at the same ground within 5 days: nearly always one match that moved. */
function sameMatchNearby(row: FeedRow, byDay: Map<string, HeldPerformance[]>): HeldPerformance | null {
  return pagesNear(row, byDay, 5).find(h => isFixture(h.title, true) && !saysTwoShows(row.title, h.title) && ['equal', 'contained'].includes(titleRelation(row.title, h.title, `${row.venue.city} ${row.venue.name}`)) && sameBuilding(row.venue, h.venue)) ?? null
}

const townOf = (v: Listing['venue']) => (v.city ?? '').trim().toLowerCase()
const placeOf = (...v: Array<Listing['venue']>) => v.map(x => `${x.city ?? ''} ${x.name ?? ''}`).join(' ')
const located = (v: Listing['venue']) => !!v.postcode || v.lat != null
/**
 * Where a row belongs among these pages: its one possible page, a question, or nowhere. `apart`: whether the building of a
 * page is surely another one than the row's.
 */
export function placeRow<T extends Listing>(row: Listing, pages: T[], several: boolean, apart: (page: T) => boolean = () => false): Placed<T> {
  const p = placeOn(row, pages, { several }), at = londonStartMinutes(row.start)
  if (p.verdict !== 'none') return p
  // The same show in the same town at about the same time, under a venue name we can't tie to ours: most likely the page
  // we want. Never a reason for a second one.
  const town = pages.filter(x => { const m = londonStartMinutes(x.start); return townOf(x.venue) === townOf(row.venue) && (m === null || at === null || Math.abs(at - m) <= 90) && !sameBuilding(row.venue, x.venue) && !apart(x) && ['equal', 'contained'].includes(titleRelation(row.title, x.title, placeOf(row.venue, x.venue))) })
  return town.length ? { page: null, verdict: 'uncertain', why: 'the same show in the same town, at a venue named differently', ids: town } : p
}

/** A start from here on is a club night or a feed's filler: it needs something else that says so. */
export const LATE_MINUTES = 22 * 60 + 45
/** What is doubtful about a start. A venue whose other nights say "11PM - 6AM" is a club; elsewhere 23:00 is a question. */
export function startDoubts(rows: Array<{ start: string; venue: Listing['venue']; lateTimeBacked?: boolean }>): (r: { start: string; venue: Listing['venue']; lateTimeBacked?: boolean }) => string | null {
  const word = (v: Listing['venue']) => `${v.name}|${v.city}`.toLowerCase(), late = new Set(rows.filter(r => r.lateTimeBacked).map(r => word(r.venue)))
  return r => { const at = londonStartMinutes(r.start); return at === null ? 'the feed gives no start time' : at >= LATE_MINUTES && !r.lateTimeBacked && !late.has(word(r.venue)) ? 'a start this late, and nothing in the feed\'s text backs it up' : null }
}

type Found = { page: HeldPerformance; why: string } | { ask: string; ids: HeldPerformance[] } | null
/**
 * The page for a row that has none yet. Pages people can see come first, then listings folded into them, then what we hold
 * but do not show. A cancelled performance still answers for itself: no offer is put on it and no second page is made.
 */
function findPage(row: FeedRow, sameDay: HeldPerformance[], several: boolean): Found {
  const shown = sameDay.filter(h => SHOWN.has(h.status)), off = sameDay.filter(h => !SHOWN.has(h.status))
  const apart = (h: HeldPerformance) => row.placeKnown === undefined || row.placeKnown && located(h.venue)
  const dead = placeRow(row, off, several, apart), isNow = (h: HeldPerformance) => `we hold this performance as ${h.status}`
  const p = placeRow(row, shown, several, apart)
  if (p.page) {
    // The page found may itself be a copy its seller's cancellation has not reached. A seller that closes one listing and
    // opens another for the night is different: then a source as high as the one that cancelled lists it.
    const rank = (h: HeldPerformance) => h.ref ? AUTHORITY[h.ref.provider] : 0, over = dead.page && isOff(dead.page.status) && rank(dead.page) > rank(p.page) ? dead.page : null
    return over ? { ask: isNow(over), ids: [over, p.page] } : { page: p.page, why: p.why }
  }
  if (p.verdict === 'uncertain') return { ask: p.why, ids: p.ids }
  const copies = shown.flatMap(h => (h.copies ?? []).map(c => ({ ...c, of: h }))), c = copies.length ? placeOn(row, copies, { several }) : null
  if (c && c.verdict !== 'none') {
    const homes = [...new Set(c.ids.map(x => x.of))], fits = comparePerformance({ ...row, ref: null }, { ...homes[0], ref: null }, { several: true })
    if (c.verdict === 'same' || homes.length === 1 && c.ids.every(x => comparePerformance(row, x, { several }).verdict === 'same')) {
      if (!/^another (day|performance|kind|building)|say two shows/.test(fits.why)) return { page: homes[0], why: `${c.why}, as a listing folded into this page` }
      return { ask: `folded into a page it does not fit: ${fits.why}`, ids: homes }
    }
    return { ask: c.why, ids: homes }
  }
  return dead.verdict !== 'none' ? { ask: isNow(dead.ids[0]), ids: dead.ids } : null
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
    if (c.kind === 'review' || c.kind === 'skip') continue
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

/** Somebody said it is off: cancelled or postponed. Not merely unlisted. */
export const isOff = (s: string) => s === 'cancelled' || s === 'postponed'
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
  // A promoter can move a show from one ticket seller to another, and a listings page is not a seller's: both are asked about.
  if (c && isOff(c.said) && (rank >= AUTHORITY.see_tickets || mine.ref?.provider === 'council')) return { ask: { ids: [mine.id, off.id], why: `${c.source} ${c.said} this performance on another page; ${mine.ref?.provider === 'council' ? 'a listings site' : 'another ticket seller'} still has it` } }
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
      const moves = isOwn && Date.parse(mine.start) !== Date.parse(row.start) && (read.follows !== 'days' || londonDay(mine.start) !== londonDay(row.start))
      if (moves && read.follows === 'days') {
        // The day changes for everyone who sells from this page, so it must be this seller's to change.
        const day = byDay.get(londonDay(row.start)) ?? [], there = placeRow(row, day.filter(h => h !== mine), true, () => true)
        const no = mine.startFixed ? 'its start was set by hand or by the league' : mine.offers.some(o => !mineOnly(o.ref)) ? 'another seller sells from it on the old day' : there.verdict !== 'none' ? 'the new day already has a page for it' : isOff(mine.status) ? `it is ${mine.status}` : null
        if (no) { plan.changes.push({ kind: 'review', row, ids: [mine.id, ...there.ids.map(h => h.id)], why: `its seller moved it from ${londonDay(mine.start)} to ${londonDay(row.start)}, but ${no}` }); continue }
      }
      const fields = [...(isOwn && read.follows !== 'days' && mine.title !== row.title ? ['title' as const] : []), ...(moves ? ['start' as const] : []), ...(offer.url !== row.url ? ['url' as const] : [])]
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
    const ask = (why: string, pages: HeldPerformance[]) => plan.changes.push({ kind: 'review', row, ids: pages.map(x => x.id), why })
    const at = findPage(row, sameDay, several)
    if (at && 'ask' in at) { ask(at.ask, at.ids); continue }
    if (at && taken.has(at.page.id)) { ask('this seller already has an offer on that page', [at.page]); continue }
    if (at) { taken.add(at.page.id); plan.changes.push({ kind: 'attach', id: at.page.id, row, why: at.why }); continue }
    const day1 = sameEventOtherDay(row, byDay)
    if (day1) { ask(`a day of an event that has one page, on ${londonDay(day1.start)}`, [day1]); continue }
    if (row.noPage) { plan.changes.push({ kind: 'skip', row, why: row.noPage }); continue }
    const moved = isMatch(row) ? sameMatchNearby(row, byDay) : null
    if (moved) { ask(`the same match is listed on ${londonDay(moved.start)}: moved, or another match?`, [moved]); continue }
    const busy = sameSlot(row, sameDay)
    if (busy) { ask('another show is listed in that building at that time: another room, or this one under another name?', [busy]); continue }
    if (row.doubt) { ask(`no page for it yet, but ${row.doubt}`, []); continue }
    plan.changes.push({ kind: 'create', row })
    const day = londonDay(row.start), made: HeldPerformance = { ...row, id: `new:${refKey(row.ref)}`, offers: [{ ref: row.ref, url: row.url }], status: said }
    if (byDay.has(day)) byDay.get(day)!.push(made); else byDay.set(day, [made])
    taken.add(made.id)
  }

  // A copy its own seller no longer lists is still on sale here. It follows a cancellation all the same (StubHub had dropped
  // the Hear'Say dates weeks before anyone noticed).
  const listed = new Set(rows.map(r => refKey(r.ref)))
  for (const h of held) if (h.ref && mineOnly(h.ref) && SHOWN.has(h.status) && !listed.has(refKey(h.ref))) {
    const s = sister(h, byDay.get(londonDay(h.start)) ?? [])
    if (s.change) plan.changes.push(s.change)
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
  const planned = plan.changes.filter(c => c.kind !== 'review' && c.kind !== 'skip').length, notAttempted = planned - wrote.written - wrote.failed.length
  const state = plan.rejected || (read.failed.some(f => f.production === null) && !read.rows.length) ? 'failed' : read.failed.length ? 'partial' : 'complete'
  return { provider: read.provider, source: read.source, read: state, rows: read.rows.length, readFailures: read.failed, planned, written: wrote.written, writeFailures: wrote.failed, notAttempted, forReview: plan.changes.filter(c => c.kind === 'review').length,
    outcome: state === 'failed' ? 'failed' : state === 'complete' && !wrote.failed.length && notAttempted === 0 ? 'ok' : 'partial' }
}
