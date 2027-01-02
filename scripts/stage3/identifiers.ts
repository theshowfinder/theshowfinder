// Proves (or disproves) that the ids we work out from stored web addresses are one per performance, on a saved snapshot.
//   node --import ./tests/release/support/app-imports.mjs scripts/stage3/identifiers.ts <snapshot folder>
import { readFileSync } from 'node:fs'
import { ownRef, pageId, refKey, withSellerId } from '../../src/lib/performanceIdentity.ts'
const read = <T>(f: string) => JSON.parse(readFileSync(`${process.argv[2]}/${f}.json`, 'utf8')) as T
type Ev = { id: string; title: string; source: string | null; source_url: string | null; ticketmaster_id: string | null; slug: string }
const events = read<Ev[]>('events'), offers = read<Array<{ provider: string; id: string; url: string }>>('offers')
const idByPage = new Map<string, string>(), clash = new Set<string>()
for (const o of offers) { const k = `${o.provider}/${pageId(o.url)}`; if (idByPage.has(k) && idByPage.get(k) !== o.id) clash.add(k); idByPage.set(k, o.id) }
const rows = new Map<string, Ev[]>(), table: Record<string, Record<string, number>> = {}
for (const e of events) {
  const ref = withSellerId(ownRef(e), idByPage), t = table[ref?.provider ?? 'none'] ??= { events: 0, full_provider_id: 0, number_only: 0, page_address: 0, sources: 0, ids_on_two_events: 0 }
  t.events++; if (!ref) continue
  t[ref.basis === 'page' ? 'page_address' : ref.basis === 'number' ? 'number_only' : 'full_provider_id']++
  const k = refKey(ref); rows.set(k, [...(rows.get(k) ?? []), e])
}
const sources = new Map<string, Set<string>>()
for (const k of rows.keys()) { const [p, s] = [k.split('/')[0], k.slice(k.indexOf('/') + 1, k.indexOf(':'))]; (sources.get(p) ?? sources.set(p, new Set()).get(p)!).add(s) }
for (const [p, s] of sources) table[p].sources = s.size
const shared = [...rows].filter(([, l]) => l.length > 1)
for (const [k] of shared) table[k.split('/')[0]].ids_on_two_events++
console.table(table)
console.log('seller addresses that lead to two seller ids:', clash.size)
for (const [k, l] of shared) console.log('one id, two events:', k, l.map(e => `${e.title} (${e.source_url ?? e.ticketmaster_id})`).join(' / '))
const full = events.map(e => /#(\d+)[A-Z]{10,}$/.exec(e.source_url ?? '')).filter(m => !!m)
console.log(`Spektrix: ${full.length} full ids, ${new Set(full.map(m => m![0])).size} distinct, ${new Set(full.map(m => m![1])).size} distinct number parts`)
