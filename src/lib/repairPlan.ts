// Finds what past imports and merges got wrong, and says what would put it right. It only reads: the result is a list
// for a person to approve (Stage 3, 31 Dec 2026; run with scripts/stage3/plan.ts). Pure module.
import { officialCancellation } from './officialCancellations.ts'
import { londonDay, londonStartMinutes, sameBuilding, comparePerformance, isFixture, isMatch, NEAR_DUPLICATE_MINUTES, ownRef, placeOn, sameSource, productOf, saysTwoShows, titleRelation, type Listing } from './performanceIdentity.ts'
import { hasSeveral, LATE_MINUTES, placeRow, startDoubts } from './feedReconcile.ts'
import { isNotAShow } from './feedImportRules.ts'
import { isPackageOrClassTitle } from './eventTitles.ts'
import { AUTHORITY, type Source } from './sourceAuthority.ts'
import type { VenueLike } from './venueFamily.ts'
import { multiDayStem } from './multiDay.ts'

export interface SnapEvent {
  id: string; title: string; slug: string; source: string | null; source_url: string | null; ticketmaster_id: string | null
  status: string; start_date: string; doors?: string | null; merged_into: string | null; is_addon: boolean; venue: VenueLike
  goneFromTicketmaster: boolean
  /** Filed under sport here or by its seller. */
  sport?: boolean
}
export interface SnapOffer { provider: 'see_tickets' | 'gigsberg' | 'stubhub'; id: string; name: string; start: string; venue: VenueLike; act: string | null; url: string; eventId: string | null; state: string; inventory?: string | null
  /** The feed's own words back up a start after 10.45pm ("11PM - 6AM"). */
  lateTimeBacked?: boolean
  sport?: boolean }
export type RepairKind = 'attach-offer' | 'move-offer' | 'add-session' | 'unmerge' | 'merge' | 'check-cancellation' | 'take-off' | 'cancel-package' | 'show-again' | 'second-offer' | 'review'
export interface Repair {
  kind: RepairKind; source: string; event?: string; offer?: string; into?: string; why: string; text: string
  /** Repairs that only make sense together share one: every copy of one performance, one session and its other offers. */
  group?: string
}

const LIVE = new Set(['upcoming', 'on_sale', 'sold_out'])
export const sourceOf = (s: string | null): Source => !s ? 'ticketmaster' : s === 'see_tickets' || s === 'gigsberg' || s === 'stubhub' || s === 'organiser' ? s : /_council$/.test(s) ? 'council' : s === 'import' ? 'person' : 'spektrix'
const listing = (e: SnapEvent): Listing => ({ title: e.title, start: e.start_date, venue: e.venue, ref: ownRef(e), doors: e.doors ?? null, sport: !!e.sport })
const offerListing = (o: SnapOffer): Listing => ({ title: o.name, start: o.start, venue: o.venue, ref: { provider: o.provider, source: o.provider, id: o.id }, acts: o.act ? [o.act] : [], sport: !!o.sport })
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
  const p = placeRow(offerListing(o), sameDay.map(e => ({ ...listing(e), e })), several)
  return { page: p.page?.e ?? null, verdict: p.verdict, why: p.why, ids: p.ids.map(x => x.e) }
}

/** Seller rows on the wrong performance, and performances sold but not listed. */
export function planOffers(offers: SnapOffer[], events: SnapEvent[], hides: Set<string> = new Set()): Repair[] {
  // What we hold but do not show: cancelled, postponed, no longer listed, hidden. A resale feed that still carries such a
  // performance is no reason to make a second page for it (Thy Art Is Murder, Edinburgh).
  const offDays = new Map<string, SnapEvent[]>()
  for (const e of events) if (!e.merged_into && !e.is_addon && (!LIVE.has(e.status) || hides.has(e.id))) { const d = londonDay(e.start_date); const l = offDays.get(d); if (l) l.push(e); else offDays.set(d, [e]) }
  const days = byDay(events.filter(e => !hides.has(e.id))), byId = new Map(events.map(e => [e.id, e])), out: Repair[] = []
  const offerDays = new Map<string, SnapOffer[]>()
  for (const o of offers) { const k = `${londonDay(o.start)}|${townOf(o.venue)}`; const l = offerDays.get(k); if (l) l.push(o); else offerDays.set(k, [o]) }
  const resolve = (id: string | null) => { let e = id ? byId.get(id) : undefined; for (let i = 0; e?.merged_into && i < 5; i++) e = byId.get(e.merged_into); return e }
  const adds: Array<{ o: SnapOffer; repair: Repair }> = []
  const doubtOf = startDoubts(offers)
  for (const o of offers) {
    if (o.state === 'rejected' || productOf(o.name) === 'package') continue   // transport, parking, VIP...: never a performance
    const now = resolve(o.eventId)
    // A multi-day event is one page on purpose: its later days belong on it.
    if (now && multiDayStem(o.name) && multiDayStem(o.name) === multiDayStem(now.title)) continue
    const day = londonDay(o.start), text = `${o.provider} ${o.name} | ${o.venue.name} | ${day} ${hhmm(o.start)}`
    const near = (l: SnapEvent[] | undefined) => (l ?? []).filter(e => townOf(e.venue) === townOf(o.venue) || (titleRelation(o.name, e.title) !== 'unrelated' || o.act && e.title.toLowerCase().includes(o.act.toLowerCase())) && sameBuilding(o.venue, e.venue))
    const sameDay = near(days.get(day)), row = offerListing(o)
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
    const p = placeOffer(o, sameDay, several)
    if (p.verdict === 'none') {
      const off = placeOffer(o, near(offDays.get(day)), several)
      if (off.verdict !== 'none') { out.push({ kind: 'review', source: o.provider, offer: o.id, event: now?.id, into: off.ids[0].id, why: `already held, not shown (${[...new Set(off.ids.map(e => hides.has(e.id) ? 'hidden' : e.goneFromTicketmaster ? 'no longer listed at Ticketmaster' : e.status))].join(', ')}): ask its seller, do not add`, text: `${text} ?> ${off.ids.slice(0, 3).map(say).join(' OR ')}` }); continue }
    }
    const was = now ? `now on ${hhmm(now.start_date)} ${londonDay(now.start_date) === day ? '' : londonDay(now.start_date)}`.trim() : 'has no page'
    if (p.verdict === 'same' && p.page!.id !== now?.id) out.push({ kind: now ? 'move-offer' : 'attach-offer', source: o.provider, offer: o.id, event: now?.id, into: p.page!.id, why: `${was}; ${p.why}`, text: `${text} -> ${say(p.page!)}` })
    else if (p.verdict === 'uncertain') out.push({ kind: 'review', source: o.provider, offer: o.id, event: now?.id, into: p.ids[0].id, why: p.why, text: `${text} ?> ${p.ids.slice(0, 3).map(say).join(' OR ')}` })
    // A page exists for that day at another time. Only the seller's own two performances (or an hour in the title) prove a
    // second one; two sites giving two times may be doors and start, or a mistake.
    else if (p.verdict === 'none' && now && londonDay(now.start_date) === day && !saysTwoShows(o.name, now.title) && !hasSeveral(row, others.filter(x => x.provider === o.provider).map(offerListing))) out.push({ kind: 'review', source: o.provider, offer: o.id, event: now.id, why: 'another time than the page; this seller lists one performance', text: `${text} -> on ${say(now)}` })
    else if (p.verdict === 'none' && now && [offerListing(o), listing(now)].some(isMatch) && isFixture(o.name, true) && isFixture(now.title, true) && !saysTwoShows(o.name, now.title)) out.push({ kind: 'review', source: o.provider, offer: o.id, event: now.id, why: 'a match on another day: it moved, and one of us is out of date', text: `${text} -> on ${say(now)}` })
    else if (p.verdict === 'none' && o.inventory !== 'no_inventory' && !isNotAShow(o) && !isPackageOrClassTitle(o.name) && productOf(o.name) === 'show') {
      const doubt = doubtOf(o)
      if (doubt) out.push({ kind: 'review', source: o.provider, offer: o.id, event: now?.id, why: `missing session, but ${doubt}`, text })
      else adds.push({ o, repair: { kind: 'add-session', source: o.provider, offer: o.id, event: now?.id, why: was, text } })
    }
  }
  return [...out, ...oneAddEach(adds)]
}

/**
 * New sessions compared with each other: one performance is one page, however many offers sell it. One seller sometimes
 * lists it twice under two ids (The Vaselines, Bush Hall: 3669480 and 3669538, two allocations with their own prices).
 */
function oneAddEach(adds: Array<{ o: SnapOffer; repair: Repair }>): Repair[] {
  const out: Repair[] = [], kept: Array<Listing & { o: SnapOffer; repair: Repair; day: string }> = []
  const order = [...adds].sort((a, b) => AUTHORITY[b.o.provider] - AUTHORITY[a.o.provider] || a.o.id.localeCompare(b.o.id))
  const dayOf = new Map<string, SnapOffer[]>(); for (const a of adds) { const d = londonDay(a.o.start); dayOf.set(d, [...(dayOf.get(d) ?? []), a.o]) }
  for (const { o, repair } of order) {
    const row = offerListing(o), day = londonDay(o.start), rivals = kept.filter(k => k.day === day)
    const several = hasSeveral(row, (dayOf.get(day) ?? []).filter(x => x !== o).map(offerListing))
    // Two ids of one seller are "uncertain" by the general rule. With the same words, start and building it is one
    // performance; which of the offers to sell is a person's choice, not a second page.
    const twin = rivals.find(k => k.o.provider === o.provider && londonStartMinutes(k.start) === londonStartMinutes(o.start) && titleRelation(k.title, o.name, placeOf(k.venue, o.venue)) === 'equal' && ['venue', 'name'].includes(sameBuilding(k.venue, o.venue) ?? ''))
    const close = rivals.find(k => k.o.provider === o.provider && titleRelation(k.title, o.name, placeOf(k.venue, o.venue)) === 'equal' && sameBuilding(k.venue, o.venue) && Math.abs(Date.parse(k.start) - Date.parse(o.start)) < 75 * 60_000)
    if (!twin && close) { const group = close.repair.group ??= `add:${close.o.provider}/${close.o.id}`; out.push({ ...repair, kind: 'review', group, into: `offer ${close.o.id}`, why: 'one seller, one show, two starts too close to be two performances: which is right?', text: `${repair.text} ?= ${close.repair.text}` }); continue }
    if (twin) { const group = twin.repair.group ??= `add:${twin.o.provider}/${twin.o.id}`; out.push({ kind: 'second-offer', group, source: o.provider, offer: o.id, into: `offer ${twin.o.id}`, why: 'one seller lists this performance twice, under two ids: one page, and a person picks the offer', text: `${repair.text} = ${twin.repair.text}` }); continue }
    const p = placeOn(row, rivals, { several })
    if (p.page) { const group = p.page.repair.group ??= `add:${p.page.o.provider}/${p.page.o.id}`; out.push({ kind: 'second-offer', group, source: o.provider, offer: o.id, into: `offer ${p.page.o.id}`, why: 'another seller of a session being added: same page', text: `${repair.text} = ${p.page.repair.text}` }); continue }
    if (p.verdict === 'uncertain') { const group = p.ids[0].repair.group ??= `add:${p.ids[0].o.provider}/${p.ids[0].o.id}`; out.push({ ...repair, kind: 'review', group, into: `offer ${p.ids[0].o.id}`, why: `may be the same as another session being added: ${p.why}`, text: `${repair.text} ?= ${p.ids[0].repair.text}` }); continue }
    kept.push({ ...row, o, repair, day }); out.push(repair)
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
    if (multiDayStem(e.title) || multiDayStem(kept.title) || pa === 'package' || pb === 'package') continue   // buses, parking: folded into the show on purpose
    const a = { ...listing(e), ref: null }, b = { ...listing(kept), ref: null }
    const several = hasSeveral(listing(kept), (around.get(`${londonDay(kept.start_date)}|${townOf(kept.venue)}`) ?? []).filter(l => !(l.ref && listing(kept).ref && l.ref.id === listing(kept).ref!.id)))
    const v = comparePerformance(a, b, { several })
    if (v.verdict === 'same') continue
    const rel = titleRelation(e.title, kept.title, placeOf(e.venue, kept.venue)), src = sourceOf(e.source), text = `${say(e)} -> ${say(kept)}`
    const ra = ownRef(e), rb = ownRef(kept), ta = londonStartMinutes(e.start_date), tb = londonStartMinutes(kept.start_date)
    const apart = ta !== null && tb !== null && londonDay(e.start_date) === londonDay(kept.start_date) ? Math.abs(ta - tb) : 0
    const add = (kind: 'unmerge' | 'review', why: string) => out.push({ kind, source: src, event: e.id, into: kept.id, why, text })
    const lateOf = (t: number | null) => t === null || t >= LATE_MINUTES
    if (pa !== pb && pa !== 'show' && pb !== 'show') add(lateOf(ta) && lateOf(tb) ? 'review' : 'unmerge', `two kinds of entry (${pa} / ${pb})`)
    else if (/^another day/.test(v.why)) { if (rel === 'conflict' || rel === 'unrelated') add('unmerge', 'another show on another day'); else add('review', 'same show on another day: moved, or a second date?') }
    else if (/^another performance/.test(v.why)) add('unmerge', v.why)
    else if (/say two shows/.test(v.why)) add('unmerge', v.why)
    else if (ra && rb && sameSource(ra, rb) && apart >= NEAR_DUPLICATE_MINUTES) add('review', `one seller sells both, ${apart} minutes apart: two performances?`)
    else if (/^another building/.test(v.why) || rel === 'equal' || rel === 'contained') { /* folded by a rule that knew more than the names: left alone unless the time or day is wrong */ if (/no source lists two|nothing says one is the doors/.test(v.why)) add('review', v.why) }
    else add('review', v.why)
  }
  return out
}

/**
 * Pages still listed twice for one performance, settled as a group: everything that could be one performance is looked at
 * together. Only when every page in the group is the same performance as every other is one kept and the rest joined to
 * it. `checked` holds the starts a page's own seller gave that day when asked (London time): if it sells another
 * performance, an untimed copy could be either. Otherwise the whole group is one question (Art History's Funniest Bits: one tourism page, two theatre pages).
 * The page kept is the highest source's that gives a start. A start is never taken from the page that goes, or made up.
 * `prefer` settles which page stays among equally good sources. `evidence`: sellers' listings that are no pages of ours, which
 * can show that a day has two performances.
 */
export function planDuplicates<E extends SnapEvent>(events: E[], checked: Map<string, string[]> = new Map(), o: { prefer?: (a: E, b: E) => number; evidence?: Listing[] } = {}): Repair[] {
  const out: Repair[] = [], sellers = new Map<string, Listing[]>()
  for (const l of o.evidence ?? []) { const k = `${londonDay(l.start)}|${(l.venue.city ?? '').toLowerCase()}`, x = sellers.get(k); if (x) x.push(l); else sellers.set(k, [l]) }
  for (const list of byDay(events).values()) {
    const towns = new Map<string, SnapEvent[]>()
    for (const e of list) { const k = (e.venue.city ?? '').toLowerCase(); const l = towns.get(k); if (l) l.push(e); else towns.set(k, [e]) }
    for (const here of towns.values()) {
      const sold2 = sellers.get(`${londonDay(here[0].start_date)}|${(here[0].venue.city ?? '').toLowerCase()}`) ?? []
      const pairs = new Map<string, { exact: boolean; why: string }>(), links = new Map<string, Set<string>>()
      const key = (a: SnapEvent, b: SnapEvent) => a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`
      for (let i = 0; i < here.length; i++) for (let j = i + 1; j < here.length; j++) {
        const a = here[i], b = here[j]
        if (titleRelation(a.title, b.title) === 'unrelated' || !sameBuilding(a.venue, b.venue)) continue
        const v = comparePerformance(listing(a), listing(b), { several: hasSeveral(listing(a), [...here.filter(e => e !== a).map(listing), ...sold2]) })
        const rel = titleRelation(a.title, b.title, `${a.venue.city} ${a.venue.name} ${b.venue.name}`)
        // Not certain, but the names agree and two sources differ only on the time (or one gives none): part of the question.
        const ask = v.verdict === 'uncertain' && (rel === 'equal' || rel === 'contained') && (/minutes apart|no time/.test(v.why) || /two ids/.test(v.why) && Date.parse(a.start_date) === Date.parse(b.start_date) && londonStartMinutes(a.start_date) !== null)
        if (v.verdict !== 'same' && !ask) continue
        pairs.set(key(a, b), { exact: v.verdict === 'same' && rel === 'equal', why: v.verdict !== 'same' ? `listed twice? ${v.why}` : rel === 'equal' ? v.why : `${v.why}, titles differ` })
        for (const [x, y] of [[a, b], [b, a]]) links.set(x.id, (links.get(x.id) ?? new Set()).add(y.id))
      }
      const done = new Set<string>(), byId = new Map(here.map(e => [e.id, e]))
      for (const start of [...links.keys()].sort()) {
        if (done.has(start)) continue
        const ids = [start]; done.add(start)
        for (let i = 0; i < ids.length; i++) for (const n of links.get(ids[i])!) if (!done.has(n)) { done.add(n); ids.push(n) }
        const all = ids.map(id => byId.get(id)!), timed = (e: SnapEvent) => londonStartMinutes(e.start_date) !== null
        const [keep, ...rest] = [...all].sort((a, b) => Number(timed(b)) - Number(timed(a)) || AUTHORITY[sourceOf(b.source)] - AUTHORITY[sourceOf(a.source)] || (o.prefer?.(a as E, b as E) ?? 0) || a.id.localeCompare(b.id))
        const group = `copies:${keep.id}`, whys: string[] = []
        for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { const p = pairs.get(key(all[i], all[j])); if (!p?.exact) whys.push(p?.why ?? 'not every page is the same performance as every other') }
        // Keeping the timed page may mean keeping the lower source's word for the start: that is a person's call.
        const lower = !whys.length && rest.find(e => !timed(e) && AUTHORITY[sourceOf(e.source)] > AUTHORITY[sourceOf(keep.source)])
        if (lower) whys.push(`${sourceOf(lower.source)} gives no start; ${sourceOf(keep.source)} says ${hhmm(keep.start_date)}: which is right?`)
        const sold = checked.get(keep.id), agrees = sold?.length === 1 && sold[0] === hhmm(keep.start_date)
        if (sold && !agrees) whys.push(sold.length ? `its seller lists ${sold.join(' and ')} that day` : 'its seller no longer lists it')
        for (const drop of rest) out.push({ kind: whys.length ? 'review' : 'merge', group, source: sourceOf(drop.source), event: drop.id, into: keep.id, why: whys.length ? (all.length > 2 ? `${all.length} pages, one question: ${whys[0]}` : whys[0]) : `${pairs.get(key(drop, keep))!.why}; the page kept already says ${hhmm(keep.start_date)}${agrees ? ', and its seller confirms that as the only one' : ''}`, text: `${say(drop)} -> ${say(keep)}` })
      }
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
  const sellerLive = new Map<string, SnapEvent[]>(), sellerCancelled = new Map<string, SnapEvent[]>(), run = new Map<string, { off: number; on: number; days: string[] }>()
  const town = (e: SnapEvent) => (e.venue.city ?? '').toLowerCase()
  for (const e of events) {
    if (AUTHORITY[sourceOf(e.source)] < 60 || e.merged_into) continue
    const k = `${town(e)}|${londonDay(e.start_date)}`
    if (e.status === 'cancelled' && !e.goneFromTicketmaster) sellerCancelled.set(k, [...(sellerCancelled.get(k) ?? []), e])
    if (LIVE.has(e.status) && productOf(e.title) === 'show') sellerLive.set(k, [...(sellerLive.get(k) ?? []), e])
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
  // A package or upgrade still on sale for a show that is off: often a separate listing the seller forgot.
  for (const e of events) {
    if (!LIVE.has(e.status) || e.merged_into || productOf(e.title) !== 'package') continue
    const k = `${town(e)}|${londonDay(e.start_date)}`, fits = (s: SnapEvent) => productOf(s.title) === 'show' && sameBuilding(s.venue, e.venue) && ['equal', 'contained'].includes(titleRelation(s.title, e.title, placeOf(s.venue, e.venue)))
    const off = (sellerCancelled.get(k) ?? []).find(fits)
    const official = off && officialCancellation(e.title, e.start_date)
    // Only with the whole tour called off in public, and the show itself cancelled by its seller. Any other package stays a question.
    if (official && !(sellerLive.get(k) ?? []).some(fits)) out.push({ kind: 'cancel-package', source: sourceOf(e.source), event: e.id, into: off.id, why: `still on sale, though its show is cancelled and the whole tour was called off on ${official.saidOn} (${official.where})`, text: `${say(e)} -> ${say(off)}` })
    else if (off && !(sellerLive.get(k) ?? []).some(fits)) out.push({ kind: 'review', source: sourceOf(e.source), event: e.id, into: off.id, why: 'a package still on sale for a show its seller cancelled', text: `${say(e)} -> ${say(off)}` })
  }
  for (const e of events) {
    if (AUTHORITY[sourceOf(e.source)] >= 60 || !LIVE.has(e.status) || e.merged_into) continue
    const kind = sourceOf(e.source)
    // A seller sometimes cancels one listing and opens another for the same night: then the show is on.
    const relisted = (sellerLive.get(`${town(e)}|${londonDay(e.start_date)}`) ?? []).some(s => comparePerformance({ ...listing(e), ref: null }, { ...listing(s), ref: null }, { several: false }).verdict === 'same')
    const twin = relisted ? undefined : (sellerCancelled.get(`${town(e)}|${londonDay(e.start_date)}`) ?? []).find(s => comparePerformance({ ...listing(e), ref: null }, { ...listing(s), ref: null }, { several: false }).verdict === 'same')
    // Ticketmaster marks a show cancelled itself (one that only vanished is kept out above). Nobody else's stored cancellation is proof.
    if (twin && kind !== 'council' && sourceOf(twin.source) === 'ticketmaster') { out.push({ kind: 'take-off', source: kind, event: e.id, into: twin.id, why: 'a resale copy still on sale; Ticketmaster\'s own page for this performance is cancelled: confirm with Ticketmaster, then take this copy off', text: `${say(e)} = ${say(twin)}` }); continue }
    if (kind !== 'council' && !twin) continue
    if (twin) { out.push({ kind: 'check-cancellation', source: kind, event: e.id, into: twin.id, why: `on sale here, but its seller's row (${sourceOf(twin.source)}) is stored as cancelled: ask the seller`, text: say(e) }); continue }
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

/** Events and offers named by two repairs that cannot both be done become one question. Run last, over the whole plan. */
export function settle(repairs: Repair[]): Repair[] {
  const goes = new Map(repairs.filter(r => r.kind === 'merge').map(r => [r.event!, r])), seen = new Map<string, Repair>()
  const clash = (r: Repair, why: string): Repair => ({ ...r, kind: 'review', why: `${why} (${r.kind}: ${r.why})` })
  return repairs.map(r => {
    if (r.kind === 'review' || r.kind === 'second-offer' || r.kind === 'check-cancellation') return r
    if (r.kind !== 'merge' && r.into && goes.has(r.into)) return clash(r, 'its page is itself to be joined to another')
    if (r.kind === 'merge' && goes.has(r.into!)) return clash(r, 'the page to keep is itself to be joined to another')
    const key = r.offer ? `${r.source}/${r.offer}` : `event/${r.event}`, first = seen.get(key)
    if (first) return clash(r, `another repair of the same ${r.offer ? 'offer' : 'event'} comes first`)
    seen.set(key, r)
    return r
  })
}

// ── Before anything is ever applied ─────────────────────────────────────────

/** What a row must still look like. Taken when the plan is made, compared when it is applied. */
export interface RowState { id: string; status: string; start_date: string; merged_into: string | null; slug: string; hidden: boolean }
export interface Evidence { offerOrEvent: string; says: 'live' | 'cancelled' | 'gone' | 'unread'; by: string; at: string }
/** Hours a source's answer stays good for. */
export const EVIDENCE_HOURS = 24

/**
 * Whether one approved repair may still be done. It needs a person's approval of this very line, every row exactly as it
 * was when planned, and the source asked again within a day. Nothing calls this to write yet.
 */
export function mayApply(repair: Repair, ctx: { approvedBy: string | null; then: RowState[]; now: RowState[]; evidence: Evidence[]; at: string }): { ok: true } | { ok: false; why: string } {
  const no = (why: string) => ({ ok: false as const, why })
  if (['review', 'check-cancellation', 'second-offer'].includes(repair.kind)) return no('a question, not a repair')
  if (!ctx.approvedBy) return no('not approved')
  for (const was of ctx.then) {
    const is = ctx.now.find(x => x.id === was.id)
    if (!is) return no(`${was.id} is gone`)
    for (const k of ['status', 'start_date', 'merged_into', 'slug', 'hidden'] as const) if (k === 'start_date' ? Date.parse(is[k]) !== Date.parse(was[k]) : is[k] !== was[k]) return no(`${was.id} has changed since (${k})`)
  }
  for (const id of [repair.event, repair.into].filter(x => x && !x.startsWith('offer '))) if (!ctx.then.some(x => x.id === id)) return no(`${id} was not recorded when the plan was made`)
  // A package's own listing may still say it is on: that is the fault. What is asked again is the show it belongs to.
  const off = repair.kind === 'take-off' || repair.kind === 'cancel-package'
  const about = repair.kind === 'cancel-package' ? repair.into : repair.offer ? `${repair.source}/${repair.offer}` : repair.event
  const said = ctx.evidence.filter(e => e.offerOrEvent === about).sort((a, b) => b.at.localeCompare(a.at))[0]
  if (!said) return no('its source has not been asked')
  if (Date.parse(ctx.at) - Date.parse(said.at) > EVIDENCE_HOURS * 3_600_000) return no('its source was asked too long ago')
  // Taking a copy off needs the seller to say cancelled, today. Everything else needs it to say the show is on.
  if (said.says !== (off ? 'cancelled' : 'live')) return no(`its source says ${said.says}`)
  return { ok: true }
}

/** How to put a row back exactly. Saved with each applied repair; page addresses are never part of a change. */
export const undoOf = (then: RowState[]) => then.map(({ id, status, start_date, merged_into, hidden }) => ({ id, set: { status, start_date, merged_into }, hidden }))

/** Order of work: pages people have lost come first, then sellers on the right page, then joins, then new pages. */
export function priorityOf(r: Repair): number {
  switch (r.kind) {
    case 'take-off': case 'cancel-package': case 'show-again': case 'unmerge': return 1
    case 'check-cancellation': return 2
    case 'move-offer': case 'attach-offer': return 3
    case 'merge': return /seller confirms/.test(r.why) ? 4 : 5
    case 'add-session': return 6
    default: return 7
  }
}
