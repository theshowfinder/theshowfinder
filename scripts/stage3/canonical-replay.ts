// Migration 158 on a whole saved snapshot, in a real Postgres in this process (PGlite): which pages come back to the lists,
// which leave, and how long the question takes before and after. Reads files only.
//   node scripts/stage3/canonical-replay.ts <snapshot folder> [report.json]
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { buildSiblingOffers, type SiblingEvent } from '../../src/lib/eventOffers.ts'

const [dir, out] = process.argv.slice(2), sql = (f: string) => readFileSync(new URL(`../../supabase/${f}`, import.meta.url), 'utf8')
const read = (f: string) => JSON.parse(readFileSync(`${dir}/${f}.json`, 'utf8')) as Array<Record<string, unknown>>
const M = sql('migration_158_canonical_open_pages.sql'), R = sql('rollback/migration_158_rollback.sql')
const db = new PGlite()
await db.exec(`create role service_role; create type event_status as enum ('upcoming', 'on_sale', 'sold_out', 'cancelled', 'postponed'); create table events (id uuid primary key, title text, slug text, source text, source_url text, ticketmaster_id text, status event_status not null, start_date timestamptz, doors_time timestamptz, category text, organiser_id text, merged_into uuid, is_addon boolean, venue_id uuid, created_at timestamptz);
  create table ticket_types (event_id uuid);
  create table listing_hides (event_id uuid primary key);
  create table event_canonical_map (id uuid primary key, canonical_id uuid not null, is_package boolean not null, is_canonical boolean not null, refreshed_at timestamptz not null default now());`)
const put = async (t: string, cols: string, rows: unknown[]) => { for (let i = 0; i < rows.length; i += 5000) await db.query(`insert into ${t} select ${cols} from json_populate_recordset(null::${t}, $1)`, [JSON.stringify(rows.slice(i, i + 5000))]) }
const events = read('events')
await put('events', '*', events); await put('listing_hides', '*', read('hides'));
if (existsSync(`${dir}/ticketed.json`)) await put('ticket_types', '*', (read('ticketed') as unknown as string[]).map(event_id => ({ event_id }))); await db.exec('analyze')
// The rollback file holds the views as production has them; its last step is the refresh.
await db.exec(R.match(/create or replace view[\s\S]*?(?=do \$check\$)/)![0])
type Row = { id: string; canonical_id: string; is_package: boolean }
const ask = async () => { const t = performance.now(), rows = (await db.query<Row>('select id, canonical_id, is_package from event_canonical_calc')).rows; return { ms: Math.round(performance.now() - t), map: new Map(rows.map(r => [r.id, r])) } }
const was = await ask()
await db.exec(M)
await db.exec('analyze')
const is = await ask()
const byId = new Map(events.map(e => [e.id as string, e])), hides = new Set(read('hides').map(h => h.event_id as string))
const open = (id: string) => { const e = byId.get(id); return !!e && !e.merged_into && !e.is_addon && !hides.has(id) }
const listed = (m: typeof was.map) => new Set([...m.values()].filter(r => r.id === r.canonical_id && open(r.id)).map(r => r.id))
const a = listed(was.map), b = listed(is.map), line = (id: string, m: typeof was.map) => { const e = byId.get(id)!, c = byId.get(m.get(id)!.canonical_id); return { id, page: `/events/${e.slug}`, title: e.title, start: e.start_date, source: e.source ?? 'ticketmaster', stood_in_by: c && c.id !== id ? `${c.title} ${c.start_date} /events/${c.slug}${open(c.id as string) ? '' : ' (closed)'}` : null } }
const back = [...b].filter(i => !a.has(i)).map(i => line(i, was.map)), left = [...a].filter(i => !b.has(i)).map(i => line(i, is.map))
const shut = (m: typeof was.map) => [...m.values()].filter(r => open(r.id) && !open(r.canonical_id)).length
const live = new Map(read('map').map(r => [r.id as string, r.canonical_id as string]))
// Every ticket link on an open page that stands behind another: is it offered on the page that stands for it?
const LINKS = ['tickets_url', 'see_tickets_affiliate_url', 'gigsberg_affiliate_url', 'stubhub_url', 'ttd_url'] as const
const links = (m: typeof was.map) => {
  const behind = new Map<string, Row[]>(); let on = 0, offered = 0; const missing: string[] = []
  for (const r of m.values()) if (r.id !== r.canonical_id && open(r.id)) behind.set(r.canonical_id, [...(behind.get(r.canonical_id) ?? []), r])
  for (const [main, rows] of behind) {
    const c = byId.get(main)! as never as SiblingEvent, has = new Set([...LINKS.map(k => c[k]), ...buildSiblingOffers(c, rows.map(r => ({ ...(byId.get(r.id) as never as SiblingEvent), is_package: r.is_package }))).map(o => o.url)])
    for (const r of rows) for (const k of LINKS) { const u = byId.get(r.id)![k] as string | null; if (!u) continue; on++; if (open(main) && has.has(u)) offered++; else missing.push(`${byId.get(r.id)!.title} ${r.id} ${k}`) }
  }
  return { on_pages_behind_another: on, offered_there: offered, missing }
}
const lb = links(was.map), la = links(is.map), direct = new Set([...(existsSync(`${dir}/ticketed.json`) ? read('ticketed') as unknown as string[] : []), ...events.filter(e => e.organiser_id || e.source === 'organiser').map(e => e.id as string)])
const behindAnother = (m: typeof was.map) => [...m.values()].filter(r => direct.has(r.id) && open(r.id) && r.id !== r.canonical_id).length
console.log(JSON.stringify({ ticket_links: { before: { ...lb, missing: lb.missing.length }, after: { ...la, missing: la.missing } }, our_own_checkout_behind_another_page: { before: behindAnother(was.map), after: behindAnother(is.map) }, rows: is.map.size, same_rows: was.map.size === is.map.size, old_answer_differs_from_live_map: [...was.map.values()].filter(r => live.has(r.id) && live.get(r.id) !== r.canonical_id).length, listed_before: a.size, listed_after: b.size, back_in_lists: back.length, out_of_lists: left.length, open_page_behind_closed: { before: shut(was.map), after: shut(is.map) }, answers_changed: [...is.map.values()].filter(r => was.map.get(r.id)?.canonical_id !== r.canonical_id).length, ms_before: was.ms, ms_after: is.ms }, null, 1))
if (out) writeFileSync(out, JSON.stringify({ back, left, packages: [...is.map.values()].filter(r => r.is_package && open(r.id) && was.map.get(r.id)?.canonical_id !== r.canonical_id).map(r => ({ ...line(r.id, was.map), now: byId.get(r.canonical_id)?.title })), map: [...is.map.values()].map(r => ({ id: r.id, canonical_id: r.canonical_id, is_canonical: r.id === r.canonical_id })) }, null, 1))
await db.close()
