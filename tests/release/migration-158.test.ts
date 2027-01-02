// Migration 158 on a real Postgres (PGlite, in this process: no server, no network, no live data): the live views go in from
// the rollback file, which holds them word for word, then the migration exactly as it will be run, then the refresh the jobs
// use. The whole catalogue goes through the same files in scripts/stage3/canonical-replay.ts.
import { test, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const file = (n: string) => readFileSync(new URL(`../../supabase/${n}`, import.meta.url), 'utf8')
const M = file('migration_158_canonical_open_pages.sql'), R = file('rollback/migration_158_rollback.sql')
const OLD_VIEWS = R.match(/create or replace view[\s\S]*?(?=do \$check\$)/)![0]
const REFRESH = file('migration_056_event_canonical_map.sql').match(/create or replace function public\.refresh_event_canonical\(\)[\s\S]*?\$body\$;/)![0]
const A = 'a0000000-0000-4000-8000-000000000001', B = 'a0000000-0000-4000-8000-000000000002'
type E = { k: string; title: string; at: string; source?: string; into?: string; hidden?: true; addon?: true; status?: string; venue?: string; day?: number; made?: number; doors?: string; cat?: string; own?: 'organiser' | 'types' }

const database = async () => {
  const d = new PGlite()
  await d.exec(`create role anon; create role authenticated; create role service_role; create type event_status as enum ('upcoming', 'on_sale', 'sold_out', 'cancelled', 'postponed');
    create table events (id uuid primary key default gen_random_uuid(), k text unique, title text, source text, source_url text, ticketmaster_id text, status event_status not null default 'upcoming', start_date timestamptz, doors_time timestamptz, category text, organiser_id uuid, merged_into uuid, is_addon boolean default false, venue_id uuid, created_at timestamptz not null);
    create table ticket_types (event_id uuid);
    create table listing_hides (event_id uuid primary key);
    create table event_canonical_map (id uuid primary key, canonical_id uuid not null, is_package boolean not null, is_canonical boolean not null, refreshed_at timestamptz not null default now());`)
  await d.exec(OLD_VIEWS); await d.exec('grant select on event_canonical_base, event_canonical_calc to anon, service_role'); await d.exec(REFRESH)
  return d
}
const put = async (d: PGlite, rows: E[]) => {
  for (const [i, e] of rows.entries()) await d.query(`insert into events (k, title, source, source_url, ticketmaster_id, status, start_date, is_addon, venue_id, created_at, category, doors_time)
    values ($1, $2, $3, $4, $5, $6, (current_date + $7::int + $8::time) at time zone 'Europe/London', $9, $10, '2026-09-01'::timestamptz + $11 * interval '1 hour', $12, (current_date + $7::int + $13::time) at time zone 'Europe/London')`,
  [e.k, e.title, e.source ?? null, e.source ? `https://x.example/${e.k}` : null, e.source ? null : e.k, e.status ?? 'upcoming', 60 + (e.day ?? 0), e.at, !!e.addon, e.venue ?? A, e.made ?? i, e.cat ?? 'concert', e.doors ?? null])
  for (const e of rows) { if (e.own === 'types') await d.query('insert into ticket_types select id from events where k = $1', [e.k]); if (e.own === 'organiser') await d.query('update events set organiser_id = gen_random_uuid() where k = $1', [e.k]); if (e.into) await d.query('update events set merged_into = (select id from events where k = $2) where k = $1', [e.k, e.into]); if (e.hidden) await d.query('insert into listing_hides select id from events where k = $1', [e.k]) }
}
const refresh = async (d: PGlite) => Number((await d.query<{ n: number }>('select public.refresh_event_canonical() n')).rows[0].n)
const answers = async (d: PGlite) => Object.fromEntries((await d.query<{ k: string; c: string }>('select e.k, c.k c from event_canonical_map m join events e on e.id = m.id join events c on c.id = m.canonical_id order by 1')).rows.map(r => [r.k, r.c]))
const LISTED = `select e.k from events e left join event_canonical_map m on m.id = e.id where (m.id is null or m.is_canonical) and not e.is_addon and e.merged_into is null and not exists (select 1 from listing_hides h where h.event_id = e.id) order by 1`
const listed = async (d: PGlite) => (await d.query<{ k: string }>(LISTED)).rows.map(r => r.k)
/** Before and after, on the same rows. */
const both = async (rows: E[]) => { const d = await database(); await put(d, rows); await refresh(d); const was = await listed(d); await d.exec(M); await refresh(d); const r = { was, is: await listed(d), map: await answers(d) }; await d.close(); return r }

describe('migration 158', () => {
  let db: PGlite
  const rows: E[] = [
    // Wargasm: the page others were joined into is live; an older joined one was chosen to stand for it.
    { k: 'war-old', title: 'Wargasm', at: '19:00', into: 'war' }, { k: 'war', title: 'WARGASM', at: '19:00' },
    // Newton Faulkner: the one chosen is hidden.
    { k: 'newt-hid', title: 'Newton Faulkner', at: '18:00', hidden: true }, { k: 'newt', title: 'Newton Faulkner', at: '18:00' },
    // Brooke Combe: 17:00 and 19:45; a third, 19:00 and 20:45 from two sellers (105 minutes).
    { k: 'bro-mat', title: 'Brooke Combe', at: '17:00', source: 'liverpool_council' }, { k: 'bro-eve', title: 'Brooke Combe', at: '19:45', source: 'see_tickets' },
    { k: 'late-1', title: 'Two Shows', at: '19:00' }, { k: 'late-2', title: 'Two Shows', at: '20:45', source: 'see_tickets' },
    // Twist Museum: slots of one product are one entry; the products are apart.
    ...['10:00', '10:15', '10:30'].map(at => ({ k: `tw-std-${at}`, title: 'Twist Museum STANDARD', at, cat: 'family' })), { k: 'tw-peak', title: 'Twist Museum PEAK', at: '10:00', cat: 'family' },
    { k: 'queen', title: 'Candlelight: A Tribute to Queen', at: '19:00' }, { k: 'adele', title: 'Candlelight: A Tribute to Adele', at: '19:00' }, { k: 'candle-vip', title: 'Candlelight - VIP Package', at: '19:00' }, { k: 'queen-vip', title: 'Candlelight: A Tribute to Queen - VIP Package', at: '19:00' },
    { k: 'cin-a', title: 'Cinderella', at: '14:30' }, { k: 'cin-b', title: 'Cinderella', at: '14:30', venue: B },
    // Joined twice over; joined into a page that is off; into an extra; round in a circle.
    { k: 'c1', title: 'Chain One', at: '19:00', into: 'c2' }, { k: 'c2', title: 'Chain Two', at: '19:00', into: 'c3' }, { k: 'c3', title: 'Chain Three', at: '19:00' },
    { k: 'dead', title: 'Gone Show', at: '19:00', status: 'cancelled' }, { k: 'to-dead', title: 'Gone Show', at: '19:00', into: 'dead' }, { k: 'gone-live', title: 'Gone Show', at: '19:30', source: 'see_tickets' },
    { k: 'park', title: 'Madness Parking', at: '19:00', addon: true }, { k: 'to-park', title: 'Madness', at: '19:00', into: 'park' }, { k: 'mad', title: 'Madness', at: '19:00' },
    { k: 'o1', title: 'Round', at: '19:00', into: 'o2' }, { k: 'o2', title: 'Round', at: '19:00', into: 'o1' },
    // A package finds its show by the name a joined page had.
    { k: 'len-old', title: 'The Long League', at: '19:00', source: 'see_tickets', into: 'len' }, { k: 'len', title: "Dusk 'Til Dawn with friends", at: '19:00' }, { k: 'len-vip', title: 'The Long League - Venue Premium Tickets', at: '18:30' },
  ]
  const closed = new Set(rows.filter(r => r.into || r.hidden || r.addon).map(r => r.k))
  before(async () => { db = await database(); await put(db, rows); await refresh(db) })

  test('before it: live pages are missing from the lists', async () => {
    const l = await listed(db); for (const k of ['war', 'newt', 'late-2']) assert.ok(!l.includes(k), k)
  })
  test('after it: every open page is in the lists or stands behind an open one, and nothing that was listed is lost', async () => {
    const was = await listed(db); await db.exec(M); await refresh(db); const is = await listed(db), map = await answers(db)
    assert.deepEqual(was.filter(k => !is.includes(k)), [])
    for (const r of rows) if (!closed.has(r.k) && r.status !== 'cancelled') assert.ok(!closed.has(map[r.k]), `${r.k} -> ${map[r.k]}`)
    for (const k of ['war', 'newt', 'bro-mat', 'bro-eve', 'late-1', 'late-2', 'queen', 'adele', 'cin-a', 'cin-b', 'tw-std-10:00', 'tw-peak', 'gone-live', 'mad']) assert.ok(is.includes(k), k)
    assert.deepEqual([map['tw-std-10:15'], map['tw-std-10:30']], ['tw-std-10:00', 'tw-std-10:00'])
    assert.deepEqual([map['war-old'], map['newt-hid'], map.c1, map.c2], ['war', 'newt', 'c3', 'c3']); assert.equal(map['to-dead'], 'to-dead', 'half an hour apart is not the same show'); assert.equal(map['to-park'], 'mad')
    assert.deepEqual([map.o1, map.o2, map.park], ['o1', 'o2', 'park'], 'no end to follow: itself, and not listed'); assert.ok(!is.includes('o1') && !is.includes('park'))
  })
  test('a package goes with its show by its full name; when it could be either show, with neither', async () => {
    const map = await answers(db); assert.deepEqual([map['queen-vip'], map['candle-vip'], map['len-vip']], ['queen', 'candle-vip', 'len'])
  })
  test('asked again, nothing changes; the order the rows were made in does not decide who is hidden', async () => {
    assert.equal(await refresh(db), 0)
    const turned = await both(rows.map((r, i) => ({ ...r, made: rows.length - i }))); assert.deepEqual(turned.is.filter(k => !/^tw-std/.test(k)), (await listed(db)).filter(k => !/^tw-std/.test(k)))
  })
  test('who may read the views is as before, and the second still asks as the reader', async () => {
    const r = (await db.query<{ n: string; o: string[] | null; anon: boolean }>(`select relname n, reloptions o, has_table_privilege('anon', oid, 'select') anon from pg_class where relname like 'event_canonical_%' and relkind = 'v' order by 1`)).rows
    assert.deepEqual(r, [{ n: 'event_canonical_base', o: null, anon: true }, { n: 'event_canonical_calc', o: ['security_invoker=true'], anon: true }])
  })
  test('run twice, or on views that changed since: it stops and changes nothing', async () => {
    const def = async (d: PGlite) => (await d.query<{ d: string }>(`select pg_get_viewdef('event_canonical_base'::regclass, true) d`)).rows[0].d
    const now = await def(db); await assert.rejects(db.exec(M), /Nothing was changed/); await db.exec('rollback'); assert.equal(await def(db), now)
  })
  test('the rollback puts back both views and every answer', async () => {
    const d = await database(); await put(d, rows); await refresh(d); const was = await answers(d)
    await d.exec(M); await refresh(d); assert.notDeepEqual(await answers(d), was)
    await d.exec(R); assert.deepEqual(await answers(d), was); await d.exec(M); await d.close()   // and the way is free again
  })

  const st = 'see_tickets', gb = 'gigsberg', co = 'derby_council'
  const all = async (...rows: E[]) => { const r = await both(rows); for (const k of r.was) assert.ok(r.is.includes(k), `${k} was listed and is not`); return r }
  const S = (k: string, at: string, o: Partial<E> = {}): E => ({ k, title: 'The Same Title', at, ...o })
  test('the same title at 19:00 and 20:00, or 19:00 and 20:30, from different sellers: both are listed', async () => {
    for (const later of ['19:30', '20:00', '20:30']) for (const source of [st, gb, co, undefined]) assert.deepEqual((await all(S('a', '19:00'), S('b', later, { source }))).is, ['a', 'b'], `${later} ${source}`)
  })
  test('one after another, each close to the next: nothing is chained', async () => {
    const times = ['18:00', '18:45', '19:30', '20:15', '21:00']; const r = await all(...times.map((at, i) => S(`t${i}`, at, { source: [undefined, st, gb, co, undefined][i] }))); assert.equal(r.is.length, 5)
  })
  test('the exact same start, from any sellers: one entry', async () => assert.deepEqual((await both([S('a', '19:30'), S('b', '19:30', { source: st }), S('c', '19:30', { source: gb })])).is, ['a']))
  test('doors on one page, start on the other, and one of them says so: one entry', async () => {
    assert.deepEqual((await both([S('a', '18:30', { source: co }), S('b', '19:30', { doors: '18:30' })])).is, ['b'])
    assert.deepEqual((await both([S('a', '18:30'), S('b', '19:30', { source: st, doors: '18:30' }), S('c', '19:30', { source: gb })])).is, ['a'])
  })
  test('doors prove nothing when they could mean two shows', async () => {
    const two = async (why: string, n: number, ...rows: E[]) => assert.equal((await all(...rows)).is.length, n, why)
    await two('one seller sells both', 2, S('a', '18:30'), S('b', '19:30', { doors: '18:30' }))
    await two('the first has doors of its own', 2, S('a', '18:30', { source: st, doors: '18:00' }), S('b', '19:30', { doors: '18:30' }))
    await two('a chain: doors of the one that is doors of the next', 3, S('a', '18:30', { source: st }), S('b', '19:30', { doors: '18:30', source: gb }), S('c', '20:30', { doors: '19:30' }))
    await two('two starts give the same doors', 3, S('a', '18:30', { source: co }), S('b', '19:30', { doors: '18:30' }), S('c', '20:30', { doors: '18:30', source: st }))
    await two('two doors are given for one start', 3, S('a', '18:00', { source: co }), S('b', '18:30', { source: gb }), S('c', '19:30', { doors: '18:30' }), S('d', '19:30', { doors: '18:00', source: st }))
  })
  test('timed entry to an attraction: one entry a day for each product, split at a real gap; every slot keeps its own row', async () => {
    const slot = (k: string, kind: string, at: string, o = {}): E => ({ k, title: `Fixture Museum ${kind}`, at, cat: 'family', ...o })
    const r = await all(...['10:00', '10:15', '10:30', '11:45', '15:00'].map(at => slot(`p${at}`, 'PEAK', at)), slot('s', 'STANDARD', '10:15'), slot('e', '- Standard Entry', '10:15'), slot('next', 'PEAK', '10:00', { day: 1 }))
    assert.deepEqual(r.is, ['e', 'next', 'p10:00', 'p15:00', 's']); assert.deepEqual([r.map['p10:15'], r.map['p11:45']], ['p10:00', 'p10:00']); assert.equal(Object.keys(r.map).length, 8)
  })
  test('a show that only sounds like an entry ticket is no attraction', async () => assert.equal((await all(S('a', '19:00', { title: 'Absolutely Anytime' }), S('b', '20:00', { title: 'Absolutely Anytime' }))).is.length, 2))

  test('a page that sells tickets itself is never behind another page, nor another behind it', async () => {
    for (const own of ['organiser', 'types'] as const) assert.deepEqual((await all(S('a', '19:30'), S('b', '19:30', { source: co, own }), S('c', '19:30', { source: st }), S('d', '18:30', { source: gb }), S('e', '20:30', { source: co, own, doors: '18:30' }))).is, ['a', 'b', 'd', 'e'])
  })

  const vip = (k: string, at: string, o: Partial<E> = {}): E => ({ k, title: 'The Same Title - VIP Package', at, ...o })
  test('two sessions, each with a package of the same name: each goes with its own start; between them, with neither', async () => {
    const r = await all(S('mat', '14:30'), S('eve', '19:30'), vip('v-mat', '14:30'), vip('v-eve', '19:30'), vip('v-early', '13:00'), vip('v-18', '18:00'))
    assert.deepEqual(['v-mat', 'v-eve', 'v-early', 'v-18'].map(k => r.map[k]), ['mat', 'eve', 'v-early', 'v-18']); assert.deepEqual(r.is, ['eve', 'mat', 'v-18', 'v-early'])
  })
  test('two sellers\' starts half an hour apart are two sessions to a package as well', async () => assert.equal((await all(S('a', '19:00'), S('b', '19:30', { source: st }), vip('v', '18:00'))).map.v, 'v'))
  test('one show that day: its package goes with it though it opens two hours before', async () => assert.equal((await both([S('a', '19:30'), vip('v', '17:30')])).map.v, 'a'))
  test('the evening is cancelled: its package is not given to the matinee', async () => {
    for (const at of ['18:00', '19:30']) assert.equal((await both([S('mat', '14:30'), S('eve', '19:30', { status: 'cancelled' }), vip('v', at)])).map.v, 'v', at)
  })
  test('a cancelled page is in no answer, as before', async () => assert.deepEqual(Object.keys((await both([S('a', '19:30'), S('x', '19:30', { status: 'cancelled' })])).map), ['a']))
})
