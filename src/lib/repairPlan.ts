// Finds what past imports and merges got wrong, and says what would put it right. It only reads: the result is a list
// for a person to approve (Stage 3, 31 Dec 2026; run with scripts/stage3/plan.ts). Pure module.
import { londonDay, londonStartMinutes, sameBuilding, comparePerformance, isFixture, NEAR_DUPLICATE_MINUTES, ownRef, placeOn, sameSource, productOf, saysTwoShows, titleRelation, type Listing } from './performanceIdentity.ts'
import { hasSeveral } from './feedReconcile.ts'
import { isNotAShow } from './feedImportRules.ts'
import { isPackageOrClassTitle } from './eventTitles.ts'
import { AUTHORITY, type Source } from './sourceAuthority.ts'
import type { VenueLike } from './venueFamily.ts'
import { multiDayStem } from './multiDay.ts'

export interface SnapEvent {
  id: string; title: string; slug: string; source: string | null; source_url: string | null; ticketmaster_id: string | null
  status: string; start_date: string; doors?: string | null; merged_into: string | null; is_addon: boolean; venue: VenueLike
  goneFromTicketmaster: boolean
}
export interface SnapOffer { provider: 'see_tickets' | 'gigsberg' | 'stubhub'; id: string; name: string; start: string; venue: VenueLike; act: string | null; url: string; eventId: string | null; state: string; inventory?: string | null }
export type RepairKind = 'attach-offer' | 'move-offer' | 'add-session' | 'unmerge' | 'merge' | 'check-cancellation' | 'show-again' | 'review'
export interface Repair { kind: RepairKind; source: string; event?: string; offer?: string; into?: string; why: string; text: string }

const LIVE = new Set(['upcoming', 'on_sale', 'sold_out'])
export const sourceOf = (s: string | null): Source => !s ? 'ticketmaster' : s === 'see_tickets' || s === 'gigsberg' || s === 'stubhub' || s === 'organiser' ? s : /_council$/.test(s) ? 'council' : s === 'import' ? 'person' : 'spektrix'
const listing = (e: SnapEvent): Listing => ({ title: e.title, start: e.start_date, venue: e.venue, ref: ownRef(e), doors: e.doors ?? null })
const offerListing = (o: SnapOffer): Listing => ({ title: o.name, start: o.start, venue: o.venue, ref: { provider: o.provider, source: o.provider, id: o.id }, acts: o.act ? [o.act] : [] })
const hhmm = (iso: string) => { const m = londonStartMinutes(iso); return m === null ? 'no time' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }
const say = (e: { title: string; start_date: string; venue: VenueLike }) => `${e.title} | ${e.venue.name} | ${londonDay(e.start_date)} ${hhmm(e.start_date)}`

/** Live pages by day, for looking up what else is on. */
export function byDay(events: SnapEvent[]): Map<string, SnapEvent[]> {
  const out = new Map<string, SnapEvent[]>()
  for (const e of events) if (LIVE.has(e.status) && !e.merged_into && !e.is_addon) { const d = londonDay(e.start_date); const l = out.get(d); if (l) l.push(e); else out.set(d, [e]) }
  return out
}

const townOf = (v: VenueLike) => (v.city ?? '').trim().toLowerCase()
const placeOf = (...v: VenueLike[]) => v.map(x => `${x.city ?? ''} ${x.name ?? ''}`).join(' ')

/** Where one seller's row belongs: its one possible page, a question, or nowhere yet. */
export function placeOffer(o: SnapOffer, sameDay: SnapEvent[], several: boolean): { page: SnapEvent | null; verdict: 'same' | 'uncertain' | 'none'; why: string; ids: SnapEvent[] } {
  const row = offerListing(o), at = londonStartMinutes(o.start), pages = sameDay.map(e => ({ ...listing(e), e }))
  const p = placeOn(row, pages, { several })
  if (p.verdict !== 'none') return { page: p.page?.e ?? null, verdict: p.verdict, why: p.why, ids: p.ids.map(x => x.e) }
  // The same show in the same town at about the same time, under a venue name we can't tie to ours: most likely the page
  // we want. Never a reason for a second one.
  const town = pages.filter(x => { const m = londonStartMinutes(x.start); return townOf(x.venue) === townOf(row.venue) && (m === null || at === null || Math.abs(at - m) <= 90) && !sameBuilding(row.venue, x.venue) && ['equal', 'contained'].includes(titleRelation(o.name, x.title, placeOf(row.venue, x.venue))) })
  return town.length ? { page: null, verdict: 'uncertain', why: 'the same show in the same town, at a venue named differently', ids: town.map(x => x.e) } : { page: null, verdict: 'none', why: 'no page for this performance', ids: [] }
}

/** Seller rows on the wrong performance, and performances sold but not listed. */
export function planOffers(offers: SnapOffer[], events: SnapEvent[]): Repair[] {
  const days = byDay(events), byId = new Map(events.map(e => [e.id, e])), out: Repair[] = []
  const offerDays = new Map<string, SnapOffer[]>()
  for (const o of offers) { const k = `${londonDay(o.start)}|${townOf(o.venue)}`; const l = offerDays.get(k); if (l) l.push(o); else offerDays.set(k, [o]) }
  const resolve = (id: string | null) => { let e = id ? byId.get(id) : undefined; for (let i = 0; e?.merged_into && i < 5; i++) e = byId.get(e.merged_into); return e }
  for (const o of offers) {
    if (o.state === 'rejected') continue
    const now = resolve(o.eventId)
    // A multi-day event is one page on purpose: its later days belong on it.
    if (now && multiDayStem(o.name) && multiDayStem(o.name) === multiDayStem(now.title)) continue
    const day = londonDay(o.start), text = `${o.provider} ${o.name} | ${o.venue.name} | ${day} ${hhmm(o.start)}`
    const sameDay = (days.get(day) ?? []).filter(e => townOf(e.venue) === townOf(o.venue) || (titleRelation(o.name, e.title) !== 'unrelated' || o.act && e.title.toLowerCase().includes(o.act.toLowerCase())) && sameBuilding(o.venue, e.venue))
    const row = offerListing(o)
    const others = (offerDays.get(`${day}|${townOf(o.venue)}`) ?? []).filter(x => x !== o)
    const several = hasSeveral(row, [...sameDay.map(listing), ...others.map(offerListing)])
    if (now) {
      // Only another time or day proves a link wrong. Sellers name tours, sponsors and rooms differently, and a link
      // that a person or an earlier check accepted is not questioned over a name.
      const gap = Math.abs((londonStartMinutes(o.start) ?? NaN) - (londonStartMinutes(now.start_date) ?? NaN))
      const wrongDay = day !== londonDay(now.start_date)
      if (!wrongDay && !(gap > 90)) { if (saysTwoShows(o.name, now.title)) out.push({ kind: 'review', source: o.provider, offer: o.id, event: now.id, why: 'the titles say two shows', text: `${text} -> on ${say(now)}` }); continue }
      if (!wrongDay && !several && !saysTwoShows(o.name, now.title)) { out.push({ kind: 'review', source: o.provider, offer: o.id, event: now.id, why: 'on a page over 90 minutes away; nobody lists two performances', text: `${text} -> on ${say(now)}` }); continue }
    }
    const p = placeOffer(o, sameDay, several), was = now ? `now on ${hhmm(now.start_date)} ${londonDay(now.start_date) === day ? '' : londonDay(now.start_date)}`.trim() : 'has no page'
    if (p.verdict === 'same' && p.page!.id !== now?.id) out.push({ kind: now ? 'move-offer' : 'attach-offer', source: o.provider, offer: o.id, event: now?.id, into: p.page!.id, why: `${was}; ${p.why}`, text: `${text} -> ${say(p.page!)}` })
    else if (p.verdict === 'uncertain') out.push({ kind: 'review', source: o.provider, offer: o.id, event: now?.id, into: p.ids[0].id, why: p.why, text: `${text} ?> ${p.ids.slice(0, 3).map(say).join(' OR ')}` })
    // A page exists for that day at another time. Only the seller's own two performances (or an hour in the title) prove a
    // second one; two sites giving two times may be doors and start, or a mistake.
    else if (p.verdict === 'none' && now && londonDay(now.start_date) === day && !saysTwoShows(o.name, now.title) && !hasSeveral(row, others.filter(x => x.provider === o.provider).map(offerListing))) out.push({ kind: 'review', source: o.provider, offer: o.id, event: now.id, why: 'another time than the page; this seller lists one performance', text: `${text} -> on ${say(now)}` })
    else if (p.verdict === 'none' && now && isFixture(o.name) && isFixture(now.title) && !saysTwoShows(o.name, now.title)) out.push({ kind: 'review', source: o.provider, offer: o.id, event: now.id, why: 'a match on another day: it moved, and one of us is out of date', text: `${text} -> on ${say(now)}` })
    else if (p.verdict === 'none' && o.inventory !== 'no_inventory' && !isNotAShow(o) && !isPackageOrClassTitle(o.name) && productOf(o.name) === 'show') out.push({ kind: 'add-session', source: o.provider, offer: o.id, event: now?.id, why: was, text })
  }
  return out
}

/** Merges that joined two performances. Folding the days of one festival onto one page is deliberate and left alone. */
export function planMerges(events: SnapEvent[], offers: SnapOffer[] = []): Repair[] {
  const byId = new Map(events.map(e => [e.id, e])), out: Repair[] = []
  const around = new Map<string, Listing[]>()
  const put = (l: Listing) => { const k = `${londonDay(l.start)}|${townOf(l.venue)}`; const x = around.get(k); if (x) x.push(l); else around.set(k, [l]) }
  for (const e of events) put(listing(e))
  for (const o of offers) put(offerListing(o))
  for (const e of events) {
    const kept = e.merged_into ? byId.get(e.merged_into) : null
    if (!kept) continue
    const pa = productOf(e.title), pb = productOf(kept.title)
    if (multiDayStem(e.title) || multiDayStem(kept.title) || pa === 'package' || pb === 'package') continue
    const a = { ...listing(e), ref: null }, b = { ...listing(kept), ref: null }
    const several = hasSeveral(listing(kept), (around.get(`${londonDay(kept.start_date)}|${townOf(kept.venue)}`) ?? []).filter(l => !(l.ref && listing(kept).ref && l.ref.id === listing(kept).ref!.id)))
    const v = comparePerformance(a, b, { several })
    if (v.verdict === 'same') continue
    const rel = titleRelation(e.title, kept.title, placeOf(e.venue, kept.venue)), src = sourceOf(e.source), text = `${say(e)} -> ${say(kept)}`
    const ra = ownRef(e), rb = ownRef(kept), ta = londonStartMinutes(e.start_date), tb = londonStartMinutes(kept.start_date)
    const apart = ta !== null && tb !== null && londonDay(e.start_date) === londonDay(kept.start_date) ? Math.abs(ta - tb) : 0
    const add = (kind: 'unmerge' | 'review', why: string) => out.push({ kind, source: src, event: e.id, into: kept.id, why, text })
    if (pa !== pb && pa !== 'show' && pb !== 'show') add('unmerge', `two kinds of entry (${pa} / ${pb})`)
    else if (/^another day/.test(v.why)) { if (rel === 'conflict' || rel === 'unrelated') add('unmerge', 'another show on another day'); else add('review', 'same show on another day: moved, or a second date?') }
    else if (/^another performance/.test(v.why)) add('unmerge', v.why)
    else if (/say two shows/.test(v.why)) add('unmerge', v.why)
    else if (ra && rb && sameSource(ra, rb) && apart >= NEAR_DUPLICATE_MINUTES) add('review', `one seller sells both, ${apart} minutes apart: two performances?`)
    else if (/^another building/.test(v.why) || rel === 'equal' || rel === 'contained') { /* folded by a rule that knew more than the names: left alone unless the time or day is wrong */ if (/no source lists two|nothing says one is the doors/.test(v.why)) add('review', v.why) }
    else add('review', v.why)
  }
  return out
}

/** Pages still listed twice for one performance. */
export function planDuplicates(events: SnapEvent[]): Repair[] {
  const out: Repair[] = []
  for (const list of byDay(events).values()) {
    const towns = new Map<string, SnapEvent[]>()
    for (const e of list) { const k = (e.venue.city ?? '').toLowerCase(); const l = towns.get(k); if (l) l.push(e); else towns.set(k, [e]) }
    for (const here of towns.values()) for (let i = 0; i < here.length; i++) for (let j = i + 1; j < here.length; j++) {
      const a = here[i], b = here[j]
      if (!sameBuilding(a.venue, b.venue)) continue
      const v = comparePerformance(listing(a), listing(b), { several: hasSeveral(listing(a), here.filter(e => e !== a).map(listing)) })
      const rel = titleRelation(a.title, b.title, `${a.venue.city} ${a.venue.name} ${b.venue.name}`)
      // Not certain, but the names agree and two sources differ only on the time (or one gives none): someone should look.
      if (v.verdict === 'uncertain' && (rel === 'equal' || rel === 'contained') && /minutes apart|no time/.test(v.why)) out.push({ kind: 'review', source: sourceOf(b.source), event: b.id, into: a.id, why: `listed twice? ${v.why}`, text: `${say(b)} -> ${say(a)}` })
      if (v.verdict !== 'same') continue
      const exact = rel === 'equal'
      const [keep, drop] = AUTHORITY[sourceOf(a.source)] >= AUTHORITY[sourceOf(b.source)] ? [a, b] : [b, a]
      out.push({ kind: exact ? 'merge' : 'review', source: sourceOf(drop.source), event: drop.id, into: keep.id, why: exact ? v.why : `${v.why}, titles differ`, text: `${say(drop)} -> ${say(keep)}` })
    }
  }
  return out
}

/**
 * Cancellations to check with the source. A row stored as cancelled is no evidence of anything: until now a vanished page, a
 * failed read and a real cancellation were all stored alike. So these are candidates, never decisions.
 */
export function planStatuses(events: SnapEvent[], offers: SnapOffer[]): Repair[] {
  const out: Repair[] = [], selling = new Set(offers.map(o => o.eventId).filter(Boolean))
  const says = (t: string) => /cancel+ed|postponed/i.test(t)
  const cancelled = events.filter(e => e.status === 'cancelled' && !e.merged_into)
  const sellerCancelled = new Map<string, SnapEvent[]>(), run = new Map<string, { off: number; on: number; days: string[] }>()
  const town = (e: SnapEvent) => (e.venue.city ?? '').toLowerCase()
  for (const e of events) {
    if (AUTHORITY[sourceOf(e.source)] < 60 || e.merged_into) continue
    const k = `${town(e)}|${londonDay(e.start_date)}`
    if (e.status === 'cancelled' && !e.goneFromTicketmaster) sellerCancelled.set(k, [...(sellerCancelled.get(k) ?? []), e])
    const rk = `${town(e)}|${e.title.toLowerCase().replace(/[^a-z0-9]/g, '')}`
    const r = run.get(rk) ?? { off: 0, on: 0, days: [] }
    if (e.status === 'cancelled' && !e.goneFromTicketmaster) { r.off++; r.days.push(londonDay(e.start_date)) } else if (LIVE.has(e.status)) r.on++
    run.set(rk, r)
  }
  for (const e of cancelled) {
    const src = sourceOf(e.source)
    if (says(e.title)) continue
    if (selling.has(e.id)) out.push({ kind: 'review', source: src, event: e.id, why: `we say cancelled; a seller still lists it (${src})`, text: say(e) })
    else if (src === 'council' || src === 'spektrix' || e.goneFromTicketmaster) out.push({ kind: 'check-cancellation', source: src, event: e.id, why: 'stored as cancelled, with no record that anyone said so: ask the source', text: say(e) })
  }
  for (const e of events) {
    if (sourceOf(e.source) !== 'council' || !LIVE.has(e.status) || e.merged_into) continue
    const twin = (sellerCancelled.get(`${town(e)}|${londonDay(e.start_date)}`) ?? []).find(s => comparePerformance({ ...listing(e), ref: null }, { ...listing(s), ref: null }, { several: false }).verdict === 'same')
    if (twin) { out.push({ kind: 'check-cancellation', source: 'council', event: e.id, into: twin.id, why: `on sale here, but its seller's row (${sourceOf(twin.source)}) is stored as cancelled: ask the seller`, text: say(e) }); continue }
    const r = run.get(`${town(e)}|${e.title.toLowerCase().replace(/[^a-z0-9]/g, '')}`)
    const near = r && r.off > 0 && r.on === 0 && r.days.some(d => Math.abs(Date.parse(d) - Date.parse(londonDay(e.start_date))) <= 7 * 86_400_000)
    if (near) out.push({ kind: 'review', source: 'council', event: e.id, why: `its seller cancelled every performance in this town (${r!.off})`, text: say(e) })
  }
  return out
}

/** Live pages missing from every list because they are grouped under a page that no longer opens. */
export function planHidden(events: SnapEvent[], map: Array<{ id: string; canonical_id: string; is_canonical: boolean }>, hides: Set<string>): Repair[] {
  const byId = new Map(events.map(e => [e.id, e]))
  return map.filter(m => !m.is_canonical).flatMap(m => {
    const e = byId.get(m.id), main = byId.get(m.canonical_id)
    if (!e || e.merged_into || !LIVE.has(e.status) || e.is_addon || hides.has(e.id)) return []
    if (main && !main.merged_into && LIVE.has(main.status) && !hides.has(main.id)) return []
    const pkg = productOf(e.title) === 'package'
    return [{ kind: pkg ? 'review' as const : 'show-again' as const, source: sourceOf(e.source), event: e.id, into: m.canonical_id, why: main?.merged_into ? 'grouped under a page that was merged away' : 'grouped under a hidden or cancelled page', text: say(e) }]
  })
}
