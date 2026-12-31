// Runs the real theatre and council importers report-only: the sources are read live, the database is an in-memory copy
// loaded from saved files, and any write at all is an error. It never contacts production.
//   node --import ./tests/release/support/app-imports.mjs scripts/stage3/dry-run.ts <folder> <out.json> theatre <client>
//   node --import ./tests/release/support/app-imports.mjs scripts/stage3/dry-run.ts <folder> <out.json> council <source key> [pages]
// The folder holds own (theatre and council rows, all columns), events, venuesfull, hides, map, sources, state and ledger.
import { readFileSync, writeFileSync } from 'node:fs'
import { startFixtureDb } from '../../tests/release/support/fixture-db.mjs'
import { views } from '../../tests/release/support/site-fixtures.mjs'

const [dir, out, kind, key, pages] = process.argv.slice(2)
type Row = Record<string, unknown> & { id: string; city?: string; venue_id?: string }
const read = <T = Row[]>(f: string) => JSON.parse(readFileSync(`${dir}/${f}.json`, 'utf8')) as T
const { SPEKTRIX_VENUES } = await import('../../src/lib/spektrixVenues.ts')
const sources = read<Array<Row & { key: string; event_source: string }>>('sources')
const city = kind === 'theatre' ? SPEKTRIX_VENUES.find(v => v.client === key)!.city : String(sources.find(s => s.key === key)!.city)
const mySource = kind === 'theatre' ? SPEKTRIX_VENUES.find(v => v.client === key)!.source : sources.find(s => s.key === key)!.event_source
const venues = read('venuesfull'), here = new Set(venues.filter(v => String(v.city ?? '').toLowerCase().includes(city.toLowerCase())).map(v => v.id))
const full = read('own'), ids = new Set(full.map(e => e.id)), blank = Object.fromEntries(Object.keys(full[0]).map(k => [k, null]))
// Everything held in this town (other sellers' rows with the columns that matching uses), and every row of this source.
const events = [...full.filter(e => e.source === mySource || here.has(e.venue_id!)), ...read('events').filter(e => !ids.has(e.id) && here.has(e.venue_id!)).map(({ gone, kick, ...e }) => ({ ...blank, ...e, details: gone || kick ? { removed_from_ticketmaster_at: gone, kickoff_source: kick } : null }))]
const kept = new Set(events.map(e => (e as Row).id))
const fx = await startFixtureDb({ views, rpc: { refresh_event_canonical: () => 0 }, tables: {
  events, venues, artists: [], event_artists: [], sync_log: [], local_event_sources: sources, council_sync_state: read('state'),
  listing_hides: read<Array<{ event_id: string }>>('hides').filter(h => kept.has(h.event_id)), event_canonical_map: read('map').filter(m => kept.has(m.id)), local_event_urls: read<Array<{ source_key: string }>>('ledger').filter(l => l.source_key === key),
} })
Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: fx.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture', SUPABASE_SERVICE_ROLE_KEY: 'fixture' })
// Count what is asked of each site, and refuse anything of ours.
const asked: Record<string, number> = {}, real = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = String((input as Request).url ?? input), host = new URL(url).hostname
  if (/supabase|vercel|theshowfinder/.test(host)) throw new Error(`the dry run must not contact ${host}`)
  if (!url.startsWith(fx.url)) asked[host] = (asked[host] ?? 0) + 1
  return real(input, init)
}
const before = JSON.stringify(fx.db.tables), t = Date.now()
const report = kind === 'theatre' ? await (await import('../../src/lib/spektrixImport.ts')).importSpektrixVenues({ dry: true, client: key })
  : await (await import('../../src/lib/councilEvents.ts')).syncCouncilEvents({ dry: true, key, maxPages: Number(pages ?? 30), budgetMs: 900_000 })
const clean = { writes: fx.db.writes.length, unsupported: fx.db.unsupported, unchanged: JSON.stringify(fx.db.tables) === before }
writeFileSync(out, JSON.stringify({ kind, key, at: new Date().toISOString(), seconds: Math.round((Date.now() - t) / 1000), rows_held: events.length, asked, clean, report }, null, 1))
console.log(key, clean.unchanged && !clean.writes && !clean.unsupported.length ? 'nothing written' : `PROBLEM ${JSON.stringify(clean)}`, `${Math.round((Date.now() - t) / 1000)} s`)
process.exit(clean.unchanged && !clean.writes && !clean.unsupported.length ? 0 : 1)
