// Stage 3C: the seller matchers and the feed importer, run as the nightly jobs run them, against an in-memory database.
import test, { before, beforeEach, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { startFixtureDb } from './support/fixture-db.mjs'
import { event, venue, ukTime, ukDay } from './support/rows.mjs'
import { views } from './support/site-fixtures.mjs'

/* eslint-disable @typescript-eslint/no-explicit-any */
let fx: any, jobs: any, feed: any, respond: any
const realFetch = globalThis.fetch
const palladium = venue({ name: 'London Palladium', slug: 'london-palladium-london', city: 'London', postcode: 'W1F 7TF', lat: 51.5146, lng: -0.1405 })
const richmond = venue({ name: 'Richmond Theatre', slug: 'richmond-theatre-london', city: 'London', postcode: 'TW9 1QJ', lat: 51.4622, lng: -0.3036 })
const arena = venue({ name: 'Utilita Arena Newcastle', slug: 'utilita-arena-newcastle-newcastle', city: 'Newcastle', postcode: 'NE4 7NA', lat: 54.962, lng: -1.621 })
const T = () => fx.db.tables, writes = () => fx.db.writes.length
const LIVE = ['upcoming', 'on_sale', 'sold_out'], live = () => T().events.filter((e: any) => LIVE.includes(e.status) && !e.merged_into)
const noGaps = () => assert.deepEqual(fx.db.unsupported, [], 'the fixture database did not understand a query')
const match = async (s: string, o = {}) => { const r = await jobs.matchSeller(s, o); noGaps(); return r }
const load = async (o = {}) => { const r = await feed.importFeedEvents({ deadlineMs: Date.now() + 60_000, ...o }); noGaps(); return r }
/** One night: every matcher, the import, and the matchers of the next night. */
const night = async () => { for (const s of ['gigsberg', 'see_tickets', 'stubhub']) await match(s); return load() }
const look = () => JSON.stringify([T().events.map((e: any) => [e.slug, e.status, e.start_date, e.source_url, e.stubhub_url, e.gigsberg_affiliate_url, e.see_tickets_affiliate_url]).sort(), ['stubhub', 'see_tickets', 'gigsberg'].map(s => T()[`${s}_catalogue_events`].map((r: any) => [r.id, r.match_status, T().events.find((e: any) => e.id === r.matched_event_id)?.slug ?? null]).sort())])

const at = (days: number, time: string) => ({ event_date: ukDay(ukTime(days, time)), event_time: time, last_seen_at: new Date().toISOString(), gone_at: null, matched_event_id: null, match_status: 'no_match', match_reason: null })
const sh = (id: string, name: string, days: number, time: string, v = 'London Palladium', city = 'London', o = {}) => ({ id, name, ...at(days, time), venue: v, city, url: `https://www.stubhub.co.uk/x/event/${id}/?irclickid=keep-${id}`, parent_name: null, category: 'theater', labels: ['Theater'], image_url: null, min_price_usd: 80, ...o })
const st = (id: string, name: string, days: number, time: string, v = 'London Palladium', city = 'London', o = {}) => ({ id, name, ...at(days, time), venue: v, city, venue_address: null, genre: 'THEATRE', primary_artist: null, second_artist: null, feed_description: null, search_price: '20', min_price: '20', max_price: '30', url: `https://www.awin1.com/cread.php?awinaffid=1&ued=st-${id}`, ...o })
const gb = (id: number, name: string, days: number, time: string, v = 'London Palladium', city = 'London', o = {}) => ({ id, name, ...at(days, time), venue: v, city, performer1: null, performer2: null, type_name: 'Theatre', sub_type: null, image_url: null, url: `https://gigsberg.com/tickets/x/show-${id}`, inventory_status: 'available', ...o })
const tm = (slug: string, title: string, days: number, time: string, v = palladium, o = {}) => event({ slug, title, venue_id: v.id, start_date: ukTime(days, time), ticketmaster_id: slug.toUpperCase(), tickets_url: `https://www.ticketmaster.co.uk/event/${slug}`, ...o })

before(async () => {
  fx = await startFixtureDb({ tables: {}, views, rpc: {} })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: fx.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture', SUPABASE_SERVICE_ROLE_KEY: 'fixture' })
  globalThis.fetch = async (input: any, init?: any) => String(input?.url ?? input).startsWith(fx.url) ? realFetch(input, init) : new Response('not found', { status: 404 })
  jobs = await import('@/lib/sellerJobs'); feed = await import('@/lib/feedEventImport'); respond = (await import('@/lib/sellerMatchResponse')).sellerMatchResponse
})
after(async () => { globalThis.fetch = realFetch; await fx.close() })
beforeEach(() => {
  process.env.SELLER_IMPORT = 'live'
  fx.db.fail.clear(); fx.db.writes.length = 0; fx.db.unsupported.length = 0
  fx.db.tables = { venues: [palladium, richmond, arena].map(v => ({ ...v })), events: [], artists: [], event_artists: [], listing_hides: [], event_canonical_map: [], see_tickets_catalogue_events: [], stubhub_catalogue_events: [], gigsberg_catalogue_events: [], feed_import_state: [{ id: 1, mode: 'live', max_per_run: 300, gigsberg_mode: 'live', see_tickets_mode: 'live', stubhub_mode: 'live' }] }
})

describe('the first run after release only reports', () => {
  const scene = () => {
    T().events = [tm('a', 'The Fixture Players', 30, '19:30'), tm('b', 'Gone Tour', 31, '19:30', palladium, { status: 'cancelled' }), event({ slug: 'b-sh', title: 'Gone Tour', venue_id: palladium.id, start_date: ukTime(31, '19:30'), source: 'stubhub', source_url: sh('12', '', 1, '19:30').url })]
    T().stubhub_catalogue_events = [sh('11', 'The Fixture Players', 30, '19:30'), sh('12', 'Gone Tour', 31, '19:30'), sh('13', 'A New Show', 32, '19:30')]
  }
  for (const value of [undefined, '', 'dry', 'true', 'LIVE']) test(`SELLER_IMPORT=${value}: every decision is made and nothing is written`, async () => {
    scene(); if (value === undefined) delete process.env.SELLER_IMPORT; else process.env.SELLER_IMPORT = value
    const r = await match('stubhub'), i = await load()
    assert.equal(writes(), 0)
    assert.deepEqual([r.reportOnly, r.autoMatched, r.takenOff, r.links.set], [true, 1, 1, 1]); assert.equal(r.lines.length, 3)
    assert.deepEqual([i.reportOnly, i.mode, i.stubhub.wouldImport, i.stubhub.imported, i.lines.length], [true, 'dry', 1, 0, 1])
  })
  test('the same scene with the switch on does what was reported', async () => {
    scene(); const r = await match('stubhub'), i = await load()
    assert.deepEqual([r.reportOnly, r.autoMatched, r.takenOff, r.links.set, i.stubhub.imported], [false, 1, 1, 1, 1])
    assert.equal(live().length, 2)
  })
})

describe('the wrong date, venue or session', () => {
  const C = 'Cinderella Pantomime London'
  test('Cinderella: each session keeps to its own page, in any order and however often it runs', async () => {
    T().events = [tm('mat', 'Cinderella', 20, '14:30'), tm('rich', 'Cinderella', 20, '19:30', richmond)]
    T().stubhub_catalogue_events = [sh('2', C, 20, '19:30'), sh('1', C, 20, '14:30'), sh('3', C, 21, '14:30')]
    await night(); await night()
    const on = (id: string) => T().events.find((e: any) => e.id === T().stubhub_catalogue_events.find((r: any) => r.id === id).matched_event_id)
    assert.equal(on('1').slug, 'mat'); assert.equal(on('1').stubhub_url, 'https://www.stubhub.co.uk/x/event/1/?irclickid=keep-1')
    assert.deepEqual([on('2').start_date, on('2').venue_id, on('2').source].map((x, i) => i ? x : Date.parse(x)), [Date.parse(ukTime(20, '19:30')), palladium.id, 'stubhub'])
    assert.equal(Date.parse(on('3').start_date), Date.parse(ukTime(21, '14:30')))
    assert.equal(T().events.find((e: any) => e.slug === 'rich').stubhub_url, null, 'another theatre')
    assert.equal(T().events.length, 4, 'matinee and Richmond as they were, one evening and one next day added')
  })
  test('a listing already on the wrong session is reported and left for the repair list', async () => {
    const mat = tm('mat', 'Cinderella', 20, '14:30', palladium, { stubhub_url: 'x' }); T().events = [mat]
    T().stubhub_catalogue_events = [sh('2', C, 20, '19:30', undefined, undefined, { matched_event_id: mat.id, match_status: 'auto_matched' })]
    mat.stubhub_url = T().stubhub_catalogue_events[0].url; mat.stubhub_from = 63
    const r = await match('stubhub')
    assert.deepEqual([r.linkedButWrong, r.relinked, writes()], [1, 0, 0])
  })
  test('a show that moved to a day where it already has a page: no button on the old day', async () => {
    const own = event({ slug: 'own-sh5', title: 'Mover', venue_id: palladium.id, start_date: ukTime(20, '19:30'), source: 'stubhub', source_url: 'https://www.stubhub.co.uk/x/event/5/' })
    T().events = [own, tm('new', 'Mover', 25, '19:30')]
    T().stubhub_catalogue_events = [sh('5', 'Mover', 25, '19:30', undefined, undefined, { matched_event_id: own.id, match_status: 'pending' })]
    await match('stubhub')
    const r = T().stubhub_catalogue_events[0]
    assert.deepEqual([r.match_status, r.matched_event_id], ['review', null]); assert.equal(own.stubhub_url, null)
  })
  test('a show that simply moved takes its page with it, at the same address', async () => {
    const own = event({ slug: 'own-sh5', title: 'Mover', venue_id: palladium.id, start_date: ukTime(20, '19:30'), source: 'stubhub', source_url: 'https://www.stubhub.co.uk/old/event/5/' })
    T().events = [own]; T().stubhub_catalogue_events = [sh('5', 'Mover', 25, '19:30', undefined, undefined, { matched_event_id: own.id, match_status: 'pending' })]
    await match('stubhub')
    const e = T().events[0]
    assert.deepEqual([e.slug, Date.parse(e.start_date), e.stubhub_url, T().stubhub_catalogue_events[0].match_status], ['own-sh5', Date.parse(ukTime(25, '19:30')), T().stubhub_catalogue_events[0].url, 'approved_new'])
  })
})

describe('cancelled shows stay cancelled', () => {
  test('Newcastle: only the premium tickets are still listed. Not attached to, not a reason for a new page', async () => {
    T().events = [tm('hs', "Hear'say & Liberty X - Popstars: the Originals", 120, '18:00', arena, { status: 'cancelled' }), tm('hsp', "Hear'Say/Liberty X - Popstars: The Originals - Venue Premium Tickets", 120, '18:00', arena)]
    T().stubhub_catalogue_events = [sh('7', "Hear'Say & Liberty X", 120, '18:00', arena.name, 'Newcastle')]
    T().gigsberg_catalogue_events = [gb(7, "Hear'Say & Liberty X", 120, '18:00', arena.name, 'Newcastle')]
    T().see_tickets_catalogue_events = [st('7', "HEAR'SAY & LIBERTY X", 120, '18:00', arena.name, 'Newcastle')]
    await night(); await night()
    assert.equal(T().events.length, 2); assert.equal(T().events[0].status, 'cancelled')
    for (const e of T().events) assert.deepEqual([e.stubhub_url, e.gigsberg_affiliate_url, e.see_tickets_affiliate_url], [null, null, null])
    for (const s of ['stubhub', 'gigsberg', 'see_tickets']) assert.equal(T()[`${s}_catalogue_events`][0].match_status, 'review', s)
  })
  test('a resale copy goes off with its show, says who said so, and keeps its page', async () => {
    T().events = [tm('x', 'Off Tour', 50, '19:30', palladium, { status: 'cancelled' }), event({ slug: 'off-sh9', title: 'Off Tour', venue_id: palladium.id, start_date: ukTime(50, '19:30'), source: 'stubhub', source_url: 'https://www.stubhub.co.uk/x/event/9/', details: { keep: 1 } })]
    T().stubhub_catalogue_events = [sh('9', 'Off Tour', 50, '19:30')]
    await night(); await night()
    const c = T().events[1]
    assert.deepEqual([T().events.length, c.slug, c.status, c.details.keep, c.details.status_said.said, c.details.status_said.by], [2, 'off-sh9', 'cancelled', 1, 'cancelled', 'ticketmaster/ticketmaster'])
  })
  test('by hand: a page for a cancelled or already listed performance is refused, with the reason', async () => {
    T().events = [tm('x', 'Off Tour', 50, '19:30', palladium, { status: 'cancelled' }), tm('y', 'On Tour', 51, '19:30')]
    T().stubhub_catalogue_events = [sh('9', 'Off Tour', 50, '19:30'), sh('10', 'On Tour', 51, '19:30')]
    const off = await feed.createEventFromCatalogue('stubhub', '9'), on = await feed.createEventFromCatalogue('stubhub', '10'); noGaps()
    assert.match(off.error, /as cancelled/); assert.match(on.error, /already lists/); assert.equal(writes(), 0)
  })
})

test('parking, travel, hospitality and upgrades are never put on a show or given a page', async () => {
  T().events = [tm('a', 'The Fixture Players', 30, '19:30')]
  const extras = ['The Fixture Players - Parking', 'The Fixture Players Car Park', 'The Fixture Players - Return Coach Travel', 'The Fixture Players - VIP Package', 'The Fixture Players - Hospitality', 'The Fixture Players - Venue Premium Tickets']
  T().stubhub_catalogue_events = extras.map((n, i) => sh(`4${i}`, n, 30, '19:30')); T().gigsberg_catalogue_events = extras.map((n, i) => gb(40 + i, n, 30, '19:30')); T().see_tickets_catalogue_events = extras.map((n, i) => st(`4${i}`, n, 30, '19:30'))
  await night()
  assert.equal(T().events.length, 1); assert.deepEqual([T().events[0].stubhub_url, T().events[0].gigsberg_affiliate_url, T().events[0].see_tickets_affiliate_url], [null, null, null])
  T().stubhub_catalogue_events.push(sh('50', 'The Fixture Players', 30, '19:30')); await night()
  assert.ok(T().events[0].stubhub_url.includes('/event/50/'), 'the ticket for the show itself is put on')
})

describe('links that are right are left alone', () => {
  test('a person\'s link, the button\'s exact address and its tracking', async () => {
    const e = tm('a', 'Some Act Live', 30, '19:30'), f = tm('b', 'Other Act', 31, '19:30'); T().events = [e, f]
    T().stubhub_catalogue_events = [sh('1', 'A Name Nobody Would Match', 30, '19:30', undefined, undefined, { matched_event_id: e.id, match_status: 'approved_existing' }), sh('2', 'Other Act', 31, '19:30', undefined, undefined, { matched_event_id: f.id, match_status: 'auto_matched' })]
    e.stubhub_url = T().stubhub_catalogue_events[0].url; f.stubhub_url = T().stubhub_catalogue_events[1].url; e.stubhub_from = f.stubhub_from = 63
    f.gigsberg_affiliate_url = 'https://typed.in.by.hand/'
    const was = look(); for (const s of ['stubhub', 'gigsberg', 'see_tickets']) assert.equal((await match(s)).outcome, 'ok')
    assert.equal(look(), was); assert.equal(writes(), 0)
  })
  test('a run that would undo over 100 links undoes none, and says so', async () => {
    const off = Array.from({ length: 101 }, (_, i) => tm(`e${i}`, `Act Number ${i}`, 30 + i, '19:30', palladium, { status: 'cancelled' })); T().events = off
    T().stubhub_catalogue_events = off.map((e, i) => sh(`${i}`, `Act Number ${i}`, 30 + i, '19:30', undefined, undefined, { matched_event_id: e.id, match_status: 'auto_matched' }))
    const r = await match('stubhub')
    assert.equal(r.outcome, 'partial'); assert.match(r.problems.join(), /over the limit of 100: none was/); assert.ok(T().stubhub_catalogue_events.every((x: any) => x.matched_event_id))
  })
})

describe('repeated, interrupted, partial and failed runs', () => {
  const scene = () => {
    T().events = [tm('a', 'First Act', 30, '19:30'), tm('b', 'Second Act', 31, '19:30'), tm('c', 'Third Act', 32, '19:30', palladium, { status: 'cancelled' })]
    T().see_tickets_catalogue_events = [st('1', 'FIRST ACT', 30, '19:30'), st('2', 'New Act One', 33, '19:30', undefined, undefined, { primary_artist: 'New Act One' }), st('3', 'New Act Two', 34, '14:30'), st('4', 'New Act Two', 34, '19:30')]
    T().stubhub_catalogue_events = [sh('1', 'Second Act', 31, '19:30'), sh('2', 'New Act One', 33, '19:30'), sh('3', 'Third Act', 32, '19:30')]
  }
  const settle = async () => { await night(); await night() }
  const ids = new Map<string, string>()
  test('two sellers list one new show: one page, from the face-value seller, with both links a night later; a third night writes nothing', async () => {
    scene(); await settle()
    assert.equal(T().events.length, 6)
    const one = T().events.find((e: any) => e.title === 'New Act One')
    assert.equal(one.source, 'see_tickets'); assert.ok(one.stubhub_url && one.see_tickets_affiliate_url)
    fx.db.writes.length = 0; await night()
    assert.deepEqual(fx.db.writes.filter((w: any) => w.table !== 'feed_import_state'), [], 'nothing left to do')
    ids.set('end', look())
  })
  for (const table of ['events', 'see_tickets_catalogue_events', 'stubhub_catalogue_events', 'artists', 'event_artists']) for (const n of [0, 1, 2, 3]) test(`cut short after ${n} writes to ${table}, then run again: the same end, and the failure is reported`, async () => {
    scene(); fx.db.fail.add(`${table}:write=${n}`)
    const said: boolean[] = []; for (const s of ['gigsberg', 'see_tickets', 'stubhub']) said.push((await match(s)).outcome !== 'ok'); said.push((await load()).status === 'partial')
    const refused = [...fx.db.fail].some((f: any) => f === `${table}:write=0`)
    if (refused && n < 1) assert.ok(said.includes(true), 'a refused write is not a good run')
    fx.db.fail.clear(); await settle(); await night()
    assert.equal(look(), ids.get('end'))
  })
  for (const table of ['events', 'venues', 'listing_hides', 'event_canonical_map', 'see_tickets_catalogue_events', 'stubhub_catalogue_events', 'gigsberg_catalogue_events']) test(`${table} cannot be read: nothing is written and the job says it failed`, async () => {
    scene(); fx.db.fail.add(table)
    await assert.rejects(jobs.matchSeller('stubhub')); await assert.rejects(feed.importFeedEvents({ deadlineMs: Date.now() + 60_000 }))
    const r = await respond('stubhub'); assert.equal(r.status, 500); assert.equal((await r.json()).success, false)
    assert.equal(writes(), 0)
  })
  test('the switch cannot be read: the import fails rather than guessing', async () => { scene(); fx.db.fail.add('feed_import_state'); await assert.rejects(feed.importFeedEvents({ deadlineMs: Date.now() + 60_000 })); assert.equal(writes(), 0) })
  for (const table of ['events', 'stubhub_catalogue_events', 'see_tickets_catalogue_events', 'event_canonical_map', 'venues']) test(`answers about ${table} come back cut short: read on until it is all there`, async () => {
    scene(); await settle(); const was = look(); fx.db.writes.length = 0; fx.db.fail.add(`${table}:short`); await night()
    assert.equal(look(), was); assert.deepEqual(fx.db.writes.filter((w: any) => w.table !== 'feed_import_state'), [])
  })
  test('out of time: what was not reached is counted, and the run is not "ok"', async () => {
    scene(); const r = await load({ deadlineMs: Date.now() - 1 })
    assert.deepEqual([r.status, r.see_tickets.imported, r.see_tickets.skipped.not_reached], ['partial', 0, 3])
    assert.equal((await match('see_tickets', { deadlineMs: Date.now() - 1 })).outcome, 'partial')
  })
})

describe('limits and review', () => {
  test('never more than 100 new pages in a run, whatever the setting says; the rest follow', async () => {
    T().see_tickets_catalogue_events = Array.from({ length: 130 }, (_, i) => st(`n${i}`, `Brand New Act ${i}`, 30 + i, '19:30'))
    const a = await load(); assert.deepEqual([a.status, a.maxPerRun, a.see_tickets.imported, a.see_tickets.skipped.over_the_limit, live().length], ['complete', 100, 100, 30, 100])
    await match('see_tickets'); const b = await load(); assert.equal(b.see_tickets.imported, 30); assert.equal(live().length, 130)
  })
  test('the setting can lower it', async () => {
    T().feed_import_state[0].max_per_run = 2; T().see_tickets_catalogue_events = Array.from({ length: 5 }, (_, i) => st(`n${i}`, `Brand New Act ${i}`, 30 + i, '19:30'))
    assert.equal((await load()).see_tickets.imported, 2)
  })
  test('one seller switched off or to dry makes no pages; the others do', async () => {
    Object.assign(T().feed_import_state[0], { stubhub_mode: 'dry', gigsberg_mode: 'off' })
    T().stubhub_catalogue_events = [sh('1', 'Stub Only Act', 30, '19:30')]; T().see_tickets_catalogue_events = [st('1', 'See Only Act', 31, '19:30')]
    const r = await load(); assert.deepEqual([r.stubhub.wouldImport, r.stubhub.imported, r.see_tickets.imported, live().length], [1, 0, 1, 1])
  })
  test('an ambiguous listing is recorded for review with the pages it could be, once', async () => {
    T().events = [tm('a', 'Some Other Night', 30, '19:30')]; T().gigsberg_catalogue_events = [gb(5, 'Act Under Another Name', 30, '19:30')]
    await match('gigsberg'); const r = T().gigsberg_catalogue_events[0]
    assert.equal(r.match_status, 'review'); assert.match(r.match_reason, /another room, or this one under another name.*Some Other Night/); assert.equal(r.suggested_event_id, T().events[0].id)
    fx.db.writes.length = 0; await match('gigsberg'); await load()
    assert.deepEqual(fx.db.writes.filter((w: any) => w.table !== 'feed_import_state'), []); assert.equal(live().length, 1)
  })
  test('a listing whose own page was merged away or moved is asked about, not failed every night', async () => {
    const row = st('8', 'The Moved Show', 60, '19:00')
    T().events = [tm('keep', 'The Moved Show', 40, '19:00')]; T().events.push(event({ slug: 'old-8', title: 'The Moved Show', venue_id: palladium.id, start_date: ukTime(40, '19:00'), source: 'see_tickets', source_url: row.url, merged_into: T().events[0].id }))
    T().see_tickets_catalogue_events = [row]
    await match('see_tickets'); const r = await load()
    assert.deepEqual([r.status, live().length, T().see_tickets_catalogue_events[0].match_status], ['complete', 1, 'review'])
  })
})
