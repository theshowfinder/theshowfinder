// Replays the three real seller catalogues through the new planner, on a saved snapshot. Reads files only: no database, no
// network, nothing written but the report. "Before" is what the site holds; "after" is what the shared rules would leave.
//   node --import ./tests/release/support/app-imports.mjs scripts/stage3/replay.ts <snapshot folder>
import { readFileSync } from 'node:fs'
import { applyChanges, reconcileFeed, recordRun, type FeedRead, type FeedRow, type HeldPerformance } from '../../src/lib/feedReconcile.ts'
import { ownRef, refKey, comparePerformance, productOf, londonDay, type Provider } from '../../src/lib/performanceIdentity.ts'
import { isNotAShow } from '../../src/lib/feedImportRules.ts'
import { multiDayStem } from '../../src/lib/multiDay.ts'
import type { SnapOffer } from '../../src/lib/repairPlan.ts'

const dir = process.argv[2]
const read = <T>(f: string) => JSON.parse(readFileSync(`${dir}/${f}.json`, 'utf8')) as T
type Raw = Record<string, string | null> & { id: string }
const venues = new Map(read<Array<{ id: string; name: string; city: string; dup: string | null }>>('venues').map(v => [v.id, v]))
const place = (id: string | null) => { const v = venues.get(id ?? ''); return venues.get(v?.dup ?? '') ?? v ?? { id: null, name: null } }
const raw = read<Raw[]>('events'), byId = new Map(raw.map(e => [e.id, e]))
const LIVE = ['upcoming', 'on_sale', 'sold_out']
const root = (id: string | null) => { let e = byId.get(id ?? ''); for (let i = 0; e?.merged_into && i < 5; i++) e = byId.get(e.merged_into); return e }
const offers = read<SnapOffer[]>('offers').filter(o => o.state !== 'rejected' && o.inventory !== 'no_inventory' && !isNotAShow(o) && productOf(o.name) === 'show')
const days = offers.filter(o => multiDayStem(o.name)).length   // days of a festival or test match: one page on purpose, folded by multiDay.ts
const rowOf = (o: SnapOffer): FeedRow => ({ ref: { provider: o.provider, source: o.provider, id: o.id }, url: o.url, title: o.name, start: o.start, venue: o.venue, acts: o.act ? [o.act] : [], sport: !!o.sport })
let held: HeldPerformance[] = raw.filter(e => !e.merged_into && !e.is_addon).map(e => {
  const status = LIVE.includes(e.status!) ? 'live' as const : e.status === 'postponed' ? 'postponed' as const : 'cancelled' as const
  const own = ownRef({ id: e.id, source: e.source, source_url: e.source_url, ticketmaster_id: e.ticketmaster_id, slug: e.slug })
  // A seller-made page is known to the catalogue by its row, which is attached below: not twice under two ids.
  const seller = own && ['see_tickets', 'gigsberg', 'stubhub'].includes(own.provider)
  return { id: e.id, title: e.title!, start: e.start_date!, venue: place(e.venue_id), ref: seller ? null : own, status, offers: own && !seller ? [{ ref: own, url: e.source_url ?? '' }] : [], doors: e.doors_time, sport: e.category === 'sports', claims: own && !seller ? [{ source: own.provider, from: refKey(own), said: status, since: '2026-12-30', via: 'feed' as const }] : [] }
})
const page = new Map(held.map(h => [h.id, h]))
for (const p of ['see_tickets', 'gigsberg', 'stubhub'] as Provider[]) {
  const mine = offers.filter(o => o.provider === p && !multiDayStem(o.name)), rows = mine.map(rowOf)
  // Today's links, taken over only where the row really is that performance; the rest go through the rules afresh.
  let linked = 0, wrong = 0, cancelled = 0
  const used = new Set<string>()
  for (const o of mine) {
    const h = page.get(root(o.eventId)?.id ?? '')
    if (!h) continue
    if (h.status !== 'live') { cancelled++; continue }
    const v = comparePerformance({ ...rowOf(o), ref: null }, { ...h, ref: null }, { several: true })
    if (/^another (day|performance)|two shows/.test(v.why) || used.has(h.id) && v.verdict !== 'same') { wrong++; continue }
    if (used.has(h.id)) continue
    used.add(h.id); linked++; const ref = { provider: p, source: p, id: o.id }; h.offers.push({ ref, url: o.url }); h.claims = [...h.claims ?? [], { source: p, from: refKey(ref), said: 'live', since: '2026-12-30', via: 'feed' }]
  }
  const whole: FeedRead = { provider: p, source: p, rows, covers: 'all', failed: [], via: 'feed' }
  const t = performance.now(), plan = reconcileFeed(whole, held), ms = Math.round(performance.now() - t)
  const n = (k: string) => plan.changes.filter(c => c.kind === k).length
  const after = applyChanges(held, plan.changes, '2026-12-31'), again = reconcileFeed(whole, after)
  const cut = Math.floor(plan.changes.length / 2), half = applyChanges(held, plan.changes.slice(0, cut), '2026-12-31')
  const resumed = applyChanges(half, reconcileFeed(whole, half).changes, '2026-12-31')
  const sum = (hs: HeldPerformance[]) => JSON.stringify(hs.map(h => [h.id, h.start, h.status, h.offers.map(o => refKey(o.ref)).sort()]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))))
  const partial = reconcileFeed({ ...whole, rows: rows.slice(0, rows.length >> 1), failed: [{ production: null, why: 'timeout' }] }, after)
  const revived = plan.changes.filter(c => (c.kind === 'create') && held.some(h => h.status === 'cancelled' && londonDay(h.start) === londonDay(c.row.start) && comparePerformance({ ...c.row, ref: null }, { ...h, ref: null }, { several: false }).verdict === 'same')).length
  const doubled = after.filter(h => h.offers.filter(o => o.ref.provider === p).length > 1).length
  console.log(JSON.stringify({ provider: p, rows: rows.length, before: { linked_right: linked, on_wrong_performance: wrong, on_cancelled_page: cancelled }, run: { unchanged: plan.unchanged, updated: n('update'), attached: n('attach'), created: n('create'), review: n('review'), unproven_times_kept: plan.unproven, absent: plan.changes.filter(c => c.kind === 'say' && c.said === 'absent').length, problems: plan.problems }, after: { pages: after.length - held.length, pages_with_two_of_its_offers: doubled, cancelled_shows_relisted: revived }, second_run_changes: again.changes.filter(c => c.kind !== 'review').length, interrupted_then_resumed_same: sum(resumed) === sum(after), half_a_feed_marks_absent: partial.changes.filter(c => c.kind === 'say').length, record: recordRun(whole, plan, { written: plan.changes.filter(c => c.kind !== 'review').length, failed: [] }).outcome, ms }))
  if (process.argv[3]) for (const c of plan.changes.filter(c => c.kind === process.argv[3]).filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 12)) === 0)) console.log('   ', c.kind, 'row' in c ? `${c.row.title} | ${c.row.venue.name} | ${c.row.start}` : '', 'why' in c ? c.why : '')
  held = after; page.clear(); for (const h of held) page.set(h.id, h)
}
console.log(JSON.stringify({ days_of_multi_day_events_left_out: days, peak_memory_mb: Math.round(process.resourceUsage().maxRSS / 1024), total_s: Math.round(performance.now() / 1000) }))
