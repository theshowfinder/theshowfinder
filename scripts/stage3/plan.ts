// The Stage 3 repair plan, from a saved snapshot. Reads files, writes one report file. No database, no network.
//   node --import ./tests/release/support/app-imports.mjs scripts/stage3/plan.ts <snapshot folder> <report.json>
// The snapshot holds events, venues, map, hides and offers as JSON, and checked.json where sellers were asked for their starts (docs/stabilisation/stage-3-event-identity.md).
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { planDuplicates, planHidden, planMerges, planOffers, planStatuses, priorityOf, settle, sourceOf, type Repair, type SnapEvent, type SnapOffer } from '../../src/lib/repairPlan.ts'

const [dir, out] = process.argv.slice(2)
const read = <T>(f: string) => JSON.parse(readFileSync(`${dir}/${f}.json`, 'utf8')) as T
type Raw = Record<string, string | null> & { id: string }
const venues = new Map(read<Array<{ id: string; name: string; city: string; postcode: string | null; lat: number | null; lng: number | null; dup: string | null }>>('venues').map(v => [v.id, v]))
const place = (id: string | null) => { const v = venues.get(id ?? ''); return venues.get(v?.dup ?? '') ?? v ?? { id: null, name: null } }
const events: SnapEvent[] = read<Raw[]>('events').map(e => ({
  id: e.id, title: e.title!, slug: e.slug!, source: e.source, source_url: e.source_url, ticketmaster_id: e.ticketmaster_id, status: e.status!, start_date: e.start_date!, doors: e.doors_time,
  merged_into: e.merged_into, is_addon: !!e.is_addon, venue: place(e.venue_id), goneFromTicketmaster: !!e.gone, sport: e.category === 'sports',
}))
const offers = read<SnapOffer[]>('offers')
const timed = <T>(name: string, fn: () => T): T => { const t = performance.now(); const r = fn(); console.log(name.padEnd(12), `${Math.round(performance.now() - t)} ms`); return r }
const hides = new Set(read<Array<{ event_id: string }>>('hides').map(h => h.event_id))
const repairs: Repair[] = settle([
  ...timed('offers', () => planOffers(offers, events, hides)), ...timed('merges', () => planMerges(events, offers)), ...timed('duplicates', () => planDuplicates(events, new Map(existsSync(`${dir}/checked.json`) ? Object.entries(read<Record<string, string[]>>('checked')) : []))),
  ...timed('statuses', () => planStatuses(events, offers)), ...timed('hidden', () => planHidden(events, read('map'), hides)),
])
const table: Record<string, Record<string, number>> = {}
for (const r of repairs) { (table[r.source] ??= {})[r.kind] = (table[r.source]?.[r.kind] ?? 0) + 1 }
console.log(`${events.length} events, ${offers.length} offers, ${new Set(events.map(e => sourceOf(e.source))).size} kinds of source`)
console.table(table)
// Each line carries what its rows look like now, which is compared again before it could ever be applied, and the way back.
const rows = new Map(events.map(e => [e.id, e]))
const state = (r: Repair) => [r.event, r.into].flatMap(id => { const e = rows.get(id ?? ''); return e ? [{ id: e.id, status: e.status, start_date: e.start_date, merged_into: e.merged_into, slug: e.slug, hidden: hides.has(e.id) }] : [] })
writeFileSync(out, JSON.stringify(repairs.map(r => ({ ...r, priority: priorityOf(r), then: state(r) })), null, 1))
