// Runs the three sellers' real catalogues through the code the jobs use (sellerPages.ts + feedReconcile.ts), on a saved
// snapshot. Reads files only: no database, no network, nothing written but the report.
//   node --import ./tests/release/support/app-imports.mjs scripts/stage3/seller-replay.ts <snapshot folder> [report.json]
// The folder holds events, venues, map, hides and catalogues as JSON, and now (the time they were read).
import { readFileSync, writeFileSync } from 'node:fs'
import { applyChanges, type Change, type HeldPerformance } from '../../src/lib/feedReconcile.ts'
import { comparePerformance, londonDay, refKey } from '../../src/lib/performanceIdentity.ts'
import { decideWrites, LINK_COLUMN, say, type LinkRow } from '../../src/lib/sellerLinks.ts'
import { planSeller, SELLERS, sellerRef, toFeedRows, toPages, venueBook, type Seller, type SellerRow, type SiteData } from '../../src/lib/sellerPages.ts'

const [dir, out] = process.argv.slice(2)
const read = <T>(f: string) => JSON.parse(readFileSync(`${dir}/${f}.json`, 'utf8')) as T
const now = new Date(readFileSync(`${dir}/now`, 'utf8').trim()).toISOString()
const site: SiteData = { events: read('events'), venues: read('venues'), canonical: read('map'), hides: read<Array<{ event_id: string }>>('hides').map(h => h.event_id) }
const catalogues = read<Record<Seller, SellerRow[]>>('catalogues')
// extra.json: listings the sellers dropped (an address may still be on a button), StubHub's prices, and the price on each button.
const extra = read<Record<Seller, LinkRow[] | null> & { sh_price: Record<string, number | null>; from: Record<string, number> }>('extra')
for (const r of catalogues.stubhub) r.price = extra.sh_price[r.id] ?? null
for (const e of site.events) e.stubhub_from = extra.from[e.id] ?? null
const open = new Set(['upcoming', 'on_sale', 'sold_out'])
const t0 = performance.now(), book = venueBook(site.venues), pages = toPages(site, catalogues, book), built = Math.round(performance.now() - t0)
let held: HeldPerformance[] = pages.held
const lines: Array<Record<string, string>> = [], count = (cs: Change[]) => { const n: Record<string, number> = {}; for (const c of cs) { const k = c.kind === 'say' ? c.said : c.kind; n[k] = (n[k] ?? 0) + 1 } return n }
const state = (hs: HeldPerformance[]) => JSON.stringify(hs.map(h => [h.id, h.start, h.status, h.offers.map(o => refKey(o.ref)).sort()]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))))
for (const s of SELLERS) {
  const rows = toFeedRows(s, catalogues[s], book, now), t = performance.now(), plan = planSeller(s, rows, held), ms = Math.round(performance.now() - t)
  const names = new Map(held.map(h => [h.id, h])), on = new Map(held.flatMap(h => h.offers.map(o => [refKey(o.ref), h])))
  const after = applyChanges(held, plan.changes, now), again = planSeller(s, rows, after).changes
  const cuts = [0.25, 0.5, 0.9].map(x => { const half = applyChanges(held, plan.changes.slice(0, Math.floor(plan.changes.length * x)), now); return state(applyChanges(half, planSeller(s, rows, half).changes, now)) === state(after) })
  // The very writes the job would make, buttons included. Against the pages as they are: each seller's job runs on its own.
  const fresh = planSeller(s, rows, pages.held), w = decideWrites(s, catalogues[s], extra[s] ?? [], fresh, pages, pages.held, site.events, now), relinked = w.rows.filter(x => x.was === 'linked'), col = LINK_COLUMN[s]
  const byEvent = new Map(w.buttons.map(b => [b.id, b])), ending = new Set(w.off.map(c => c.id)), has = (live: boolean, then: boolean) => site.events.filter(e => (!live || open.has(e.status) && !e.merged_into && !(then && ending.has(e.id))) && (then && byEvent.has(e.id) ? byEvent.get(e.id)!.url : e[col])).length
  const half = decideWrites(s, catalogues[s].filter((_, n) => n % 2), [], planSeller(s, rows.filter((_, n) => n % 2), pages.held), pages, pages.held, site.events, now)
  const buttons = { all_events: [has(false, false), has(false, true)], on_sale_events: [has(true, false), has(true, true)], set: w.buttons.filter(b => !b.from && b.url).length, changed: w.buttons.filter(b => b.from && b.url && b.url !== b.from).length, cleared: w.buttons.filter(b => b.from && !b.url).length, price_only: w.buttons.filter(b => b.url === b.from).length, stopped: w.stop, half_the_list: { stopped: half.stop, writes: half.rows.length + half.moves.length + half.off.length + half.buttons.length } }
  const part = planSeller(s, rows.slice(0, rows.length >> 1), after)
  // Every link the run would make, checked against the page afterwards, and every new page against what we hold as off.
  const wrong = plan.changes.filter(c => c.kind === 'attach').filter(c => /^another|say two shows/.test(comparePerformance({ ...c.row, ref: null }, { ...names.get(c.id)!, ref: null }, { several: true }).why)).length
  const off = held.filter(h => h.status === 'cancelled' || h.status === 'postponed')
  const revived = plan.changes.filter(c => c.kind === 'create' && off.some(h => londonDay(h.start) === londonDay(c.row.start) && comparePerformance({ ...c.row, ref: null }, { ...h, ref: null }, { several: false }).verdict === 'same')).length
  console.log(JSON.stringify({ seller: s, catalogue: catalogues[s].length, rows: rows.length, linked_now: rows.filter(r => on.has(refKey(r.ref))).length, kept: plan.unchanged, plan: count(plan.changes), rejected: plan.rejected, problems: plan.problems, catalogue_rows_written: w.rows.length, buttons_before_after: buttons, existing_links_taken_off: relinked.length, attached_to_another_performance: wrong, cancelled_shows_listed_again: revived,
    second_run: count(again.filter(c => !['review', 'skip'].includes(c.kind))), stopped_part_way_then_resumed_same: cuts, half_a_catalogue: { rejected: part.rejected, writes: part.changes.filter(c => !['review', 'skip'].includes(c.kind) && !(c.kind === 'say' && c.said === 'absent')).length }, ms }))
  for (const c of plan.changes) if (c.kind !== 'say') lines.push({ seller: s, kind: c.kind, id: 'row' in c ? c.row.ref.id : '', row: 'row' in c ? say(c.row) : '', was: 'row' in c ? on.get(refKey(sellerRef(s, c.row.ref.id)))?.id ?? '' : '', to: (c.kind === 'review' ? c.ids : 'id' in c ? [c.id] : []).slice(0, 3).map(i => names.has(i) ? `${say(names.get(i)!)} [${names.get(i)!.status}] ${i}` : i).join(' OR '), why: 'why' in c ? c.why : '' })
  for (const w of relinked) lines.push({ seller: s, kind: 'unlink', id: w.id, row: '', was: w.from ?? '', to: w.patch.matched_event_id ?? '', why: `${w.patch.match_status}: ${w.patch.match_reason}` })
  for (const b of w.buttons) if (b.url !== b.from) lines.push({ seller: s, kind: b.url === null ? 'button off' : b.from === null ? 'button on' : 'button changed', id: '', row: b.title, was: b.from ?? '', to: b.url ?? '', why: '' })
  held = after
}
console.log(JSON.stringify({ events: site.events.length, pages: pages.held.length, built_ms: built, peak_memory_mb: Math.round(process.resourceUsage().maxRSS / 1024), total_s: Math.round(performance.now() / 1000) }))
if (out) writeFileSync(out, JSON.stringify(lines, null, 1))
