// The nightly merge on a saved snapshot, through the code the job uses (mergePlan.ts). Reads files only.
//   node --import ./tests/release/support/app-imports.mjs scripts/stage3/merge-replay.ts <snapshot folder> [report.json]
// The folder holds events, venues, map, hides and catalogues as JSON, now, and decided.json: groups a person ruled out.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { planFestivals, type DayRow } from '../../src/lib/multiDay.ts'
import { BUTTONS, planNightlyMerges, type ButtonKey, type Buttons, type PlanEvent } from '../../src/lib/mergePlan.ts'
import { toPlanEvents, sellerEvidence } from '../../src/lib/mergeInput.ts'
import { venueBook, type SellerRow, type Seller, type SiteData } from '../../src/lib/sellerPages.ts'
import { comparePerformance, londonDay, ownRef, pageId } from '../../src/lib/performanceIdentity.ts'
import { clock } from '../../src/lib/sellerPages.ts'
import { isExtraTitle } from '../../src/lib/eventTitles.ts'
import { buildSiblingOffers } from '../../src/lib/eventOffers.ts'
import { cancelledBySeller, type CancelRow } from '../../src/lib/sellerCancellations.ts'

const [dir, out] = process.argv.slice(2)
const read = <T>(f: string) => JSON.parse(readFileSync(`${dir}/${f}.json`, 'utf8')) as T
const now = new Date(readFileSync(`${dir}/now`, 'utf8').trim()).toISOString()
const site: SiteData = { events: read('events'), venues: read('venues'), canonical: read('map'), hides: read<Array<{ event_id: string }>>('hides').map(h => h.event_id) }
const t0 = performance.now(), book = venueBook(site.venues), events = toPlanEvents(site.events, book, new Set(existsSync(`${dir}/ticketed.json`) ? read<string[]>('ticketed') : [])), evidence = sellerEvidence(read<Record<Seller, SellerRow[]>>('catalogues'), book, now)
const hides = new Set(site.hides), decided = existsSync(`${dir}/decided.json`) ? read<string[][]>('decided') : []
const t1 = performance.now(), plan = planNightlyMerges(events, hides, decided, evidence), ms = Math.round(performance.now() - t1)
const byId = new Map(events.map(e => [e.id, e]))
const apply = (rows: PlanEvent[], folds: typeof plan.folds) => { const to = new Map(folds.map(f => [f.drop, f.keep])); return rows.map(e => to.has(e.id) ? { ...e, merged_into: to.get(e.id)! } : e) }
const count = <T>(xs: T[], k: (x: T) => string) => { const n: Record<string, number> = {}; for (const x of xs) n[k(x)] = (n[k(x)] ?? 0) + 1; return n }
const after = apply(events, plan.folds), end = (rows: PlanEvent[]) => JSON.stringify(rows.filter(e => e.merged_into).map(e => [e.id, e.merged_into]).sort())
const again = planNightlyMerges(after, hides, decided, evidence)
const resumed = [0.1, 0.5, 0.9].map(x => { const half = apply(events, plan.folds.slice(0, Math.floor(plan.folds.length * x))); return end(apply(half, planNightlyMerges(half, hides, decided, evidence).folds)) === end(after) })
const shuffled = end(apply(events, planNightlyMerges([...events].reverse(), hides, decided, evidence).folds)) === end(after)
const listing = (e: PlanEvent) => ({ title: e.title, start: e.start_date, doors: e.doors, venue: e.venue, ref: ownRef(e), sport: !!e.sport })
const wrong = plan.folds.filter(f => f.rule === 'same performance' && comparePerformance(listing(byId.get(f.drop)!), listing(byId.get(f.keep)!), { several: true }).verdict !== 'same').length
// The ticket buttons: what each page that goes brings along. Nothing may be left behind: every address is on the page kept.
const raw = new Map(events.map(e => [e.id, { ...e.links } as Buttons])), buttons = { on_pages_that_go: 0, already_on_the_page: 0, moved: 0, lost: 0 }
for (const f of plan.folds.filter(x => x.rule === 'same performance')) for (const k of Object.keys(BUTTONS) as ButtonKey[]) {
  const keep = raw.get(f.keep)!, theirs = raw.get(f.drop)![k]
  if (!theirs) continue
  buttons.on_pages_that_go++
  if (!keep[k]) { buttons.moved++; keep[k] = theirs } else if (pageId(keep[k]!) === pageId(theirs)) buttons.already_on_the_page++; else buttons.lost++
}
// Extras bring no button to the show's own; the page lists them as what they are.
const extras = plan.folds.filter(f => f.rule === 'extra'), offeredExtras = extras.filter(f => { const k = byId.get(f.keep)!, x = byId.get(f.drop)!; return !x.tickets_url || buildSiblingOffers({ id: k.id, title: k.title, start_date: k.start_date, tickets_url: k.tickets_url ?? null, see_tickets_affiliate_url: null, gigsberg_affiliate_url: null }, [{ id: x.id, slug: x.slug ?? '', title: x.title, start_date: x.start_date, source: x.source, tickets_url: x.tickets_url, see_tickets_affiliate_url: null, gigsberg_affiliate_url: null, is_package: true, merged_into: k.id }]).some(o => o.url === x.tickets_url) })
const direct = events.filter(e => e.direct), touched = new Set(plan.folds.flatMap(f => [f.drop, f.keep]))
const days = existsSync(`${dir}/festival_days.json`) ? planFestivals(read<DayRow[]>('festival_days').filter(r => !hides.has(r.id)), new Set(read<string[][]>('merged_reviews').flat())) : []
// Live shows joined earlier into a page nobody can open (over, off, hidden, an extra), with no open page for the same one.
const openPages = after.filter(e => !e.merged_into && !e.is_addon && !hides.has(e.id) && ['upcoming', 'on_sale', 'sold_out'].includes(e.status)), byDay = new Map<string, PlanEvent[]>()
for (const e of openPages) { const k = londonDay(e.start_date); byDay.set(k, [...(byDay.get(k) ?? []), e]) }
const endOf = (e: PlanEvent) => { let x: PlanEvent | undefined = e; for (let i = 0; i < 20 && x?.merged_into; i++) x = byId.get(x.merged_into); return x }
const openIds = new Set(openPages.map(e => e.id)), lost = events.filter(e => e.merged_into && !e.is_addon && ['upcoming', 'on_sale', 'sold_out'].includes(e.status) && !isExtraTitle(e.title) && !openIds.has(endOf(e)?.id ?? '')
  && !(byDay.get(londonDay(e.start_date)) ?? []).some(o => comparePerformance(listing(e), listing(o)).verdict !== 'different'))
const offSale = cancelledBySeller(events as CancelRow[])
console.log(JSON.stringify({ buttons, extras_still_offered_on_the_show: `${offeredExtras.length} of ${extras.length}`, direct_ticketing: { pages: direct.length, in_a_merge: direct.filter(e => touched.has(e.id)).length, asked_about: plan.questions.filter(q => q.ids.some(i => byId.get(i)!.direct)).length }, festivals: { groups: days.length, days_to_fold: days.reduce((n, d) => n + d.fold.length, 0), pages_to_open_again: days.filter(d => d.keep.merged_into).length }, live_shows_joined_into_a_closed_page: lost.length, tourism_copies_of_cancelled_shows: offSale.length, events: events.length, folds: count(plan.folds, f => f.rule), questions: plan.questions.length, why: count(plan.questions, q => q.why.replace(/\d+/g, 'N')), extras_left: plan.extrasLeft, ruled_out: plan.ruledOut, folds_that_are_not_certain: wrong, second_run: again.folds.length, stopped_then_resumed_same: resumed, any_order_same: shuffled, load_ms: Math.round(t1 - t0), plan_ms: ms, peak_mb: Math.round(process.resourceUsage().maxRSS / 1024) }, null, 1))
const say = (e: PlanEvent) => `${e.title} | ${e.venue.name} | ${londonDay(e.start_date)} ${clock(e.start_date)} [${e.source ?? 'ticketmaster'}]`
if (out) writeFileSync(out, JSON.stringify([...plan.folds.map(f => ({ kind: f.rule, drop: f.drop, keep: f.keep, page: `/events/${byId.get(f.drop)!.slug}`, leads_to: `/events/${byId.get(f.keep)!.slug}`, text: `${say(byId.get(f.drop)!)} -> ${say(byId.get(f.keep)!)}`, why: f.why })), ...days.map(d => ({ kind: 'festival days', drop: d.fold.map(x => x.id).join(' '), keep: d.keep.id, page: `/events/${(d.keep as DayRow & { slug: string }).slug}`, text: `${d.fold.map(x => x.title).join(', ') || 'nothing new'} -> ${d.keep.title} ${londonDay(d.keep.start_date)}`, why: d.keep.merged_into ? 'the first day left: its page opens again' : 'days of one event on one page' })), ...lost.map(e => ({ kind: 'joined into a closed page', drop: e.id, keep: e.merged_into!, page: `/events/${e.slug}`, text: `${say(e)} -> ${byId.has(e.merged_into!) ? `${say(byId.get(e.merged_into!)!)} (${hides.has(e.merged_into!) ? 'hidden' : byId.get(e.merged_into!)!.status})` : 'a page that is over'}`, why: 'for a person: nothing is undone automatically' })), ...offSale.map(c => ({ kind: 'cancelled by its seller', drop: c.id, keep: c.seller, page: `/events/${byId.get(c.id)!.slug}`, text: `${say(byId.get(c.id)!)} <- ${say(byId.get(c.seller)!)}`, why: c.by })), ...plan.questions.map(q => ({ kind: 'question', drop: q.ids.filter(i => i !== q.keep).join(' '), keep: q.keep, text: q.ids.map(i => say(byId.get(i)!)).join(' ?= '), why: q.why }))], null, 1))
