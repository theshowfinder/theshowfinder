// Stage 3B (31 Dec 2026): the real theatre and council imports when things go wrong. Silence is never a cancellation, a
// cancellation holds, a performance keeps its row and address, and a run says what it did not manage.
import test, { before, beforeEach, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { startFixtureDb } from './support/fixture-db.mjs'
import { event, venue, ukTime, ukDay } from './support/rows.mjs'
import { views } from './support/site-fixtures.mjs'

/* eslint-disable @typescript-eslint/no-explicit-any */
let fx: any, spektrix: any, council: any
const outside = new Map<string, { status: number; body: string }>()
const realFetch = globalThis.fetch
const events = () => fx.db.tables.events as any[]
const noGaps = () => assert.deepEqual(fx.db.unsupported, [], 'the fixture database did not understand a query')
const theatre = (n: number, name: string, city: string) => venue({ id: `00000000-0000-4000-8000-0000000000e${n}`, name, slug: `${name} ${city}`.toLowerCase().replace(/ /g, '-'), city })
const derby = theatre(1, 'Derby Theatre', 'Derby'), notts = theatre(2, 'Nottingham Playhouse', 'Nottingham'), home = theatre(3, 'HOME Manchester', 'Manchester')
before(async () => {
  fx = await startFixtureDb({ tables: {}, views, rpc: { refresh_event_canonical: () => 0 } })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: fx.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture', SUPABASE_SERVICE_ROLE_KEY: 'fixture' })
  globalThis.fetch = async (input: any, init?: any) => {
    const url = String(input?.url ?? input)
    if (url.startsWith(fx.url)) return realFetch(input, init)
    const page = outside.get(url)
    return new Response(page?.body ?? 'not found', { status: page?.status ?? 404 })
  }
  spektrix = await import('@/lib/spektrixImport'); council = await import('@/lib/councilEvents')
})
after(async () => { globalThis.fetch = realFetch; await fx.close() })
beforeEach(() => {
  outside.clear(); fx.db.fail.clear(); fx.db.writes.length = 0; fx.db.unsupported.length = 0
  fx.db.tables = {
    venues: [derby, notts, home].map(v => ({ ...v })), events: [], artists: [], event_artists: [], local_event_urls: [], sync_log: [], council_sync_state: [{ id: 1, mode: 'live', max_removals_per_run: 50 }],
    local_event_sources: [{ id: 's1', key: 'derby', city: 'Derby', label: 'Derby', event_source: 'derby_council', base_url: 'https://council.example', discovery: 'sitemap', discovery_url: '/sitemap.xml', detail_pattern: '/events/', sitemap_child_pattern: null, page_param: null, page_size: null, max_pages: 1, max_details_per_run: 100, parser: 'jsonld', enabled: true, last_run_at: null, last_stats: null }],
  }
})

describe('theatres (Spektrix)', () => {
  type Inst = { id: string; startUtc: string; start: string; cancelled?: boolean }
  const night = (n: number, day: number, o: Partial<Inst> = {}): Inst => ({ id: `${900100 + n}AKQVRLDCKCRTGTNG`, start: '', startUtc: ukTime(day, '19:30').replace('Z', ''), ...o })
  const SITES: Record<string, [string, string, Record<string, unknown>]> = {
    derbytheatre: ['https://derbytheatre.co.uk/event-sitemap.xml', 'https://derbytheatre.co.uk/event/', { attribute_ThirdPartyListings: true }],
    nottinghamplayhouse: ['https://nottinghamplayhouse.co.uk/event-sitemap.xml', 'https://nottinghamplayhouse.co.uk/events/', {}],
    home: ['', '', { attribute_ShowType: 'Theatre', attribute_IlluminateEventType: 'Performance' }],
  }
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  function on(client: string, shows: Record<string, Inst[] | number>) {
    const [map, prefix, flags] = SITES[client], api = `https://system.spektrix.com/${client}/api/v3`
    outside.set(`${api}/events`, { status: 200, body: JSON.stringify(Object.keys(shows).map((name, i) => ({ id: `E${i}`, name, lastInstanceDateTime: ukTime(200, '19:30').replace('Z', ''), ...flags }))) })
    if (map) for (const m of [map, map.replace('.xml', '2.xml')]) outside.set(m, { status: 200, body: `<?xml version="1.0"?><urlset>${Object.keys(shows).map(n => `<url><loc>${prefix}${slug(n)}/</loc></url>`).join('')}</urlset>` })
    Object.values(shows).forEach((v, i) => outside.set(`${api}/events/E${i}/instances`, typeof v === 'number' ? { status: v, body: '' } : { status: 200, body: JSON.stringify(v) }))
  }
  const run = async (client: string, outcome = 'ok') => { const r = (await spektrix.importSpektrixVenues({ client })).venues[0]; noGaps(); assert.equal(r.outcome, outcome, JSON.stringify(r)); assert.equal(r.ok, outcome === 'ok'); return r }
  const state = () => events().map(e => [e.id, e.slug, e.start_date, e.status, e.source_url, e.details?.spektrix?.instance])

  test('one theatre being down, or empty, touches nothing of another\'s', async () => {
    on('derbytheatre', { 'Sister Act': [night(1, 100), night(2, 101)] }); on('nottinghamplayhouse', { Punch: [night(1, 100), night(2, 101)] })
    await run('derbytheatre'); await run('nottinghamplayhouse')
    const before = state()
    assert.equal(before.length, 4)
    outside.set('https://system.spektrix.com/derbytheatre/api/v3/events', { status: 200, body: '[]' })
    assert.match((await run('derbytheatre', 'failed')).error, /empty/)
    outside.set('https://system.spektrix.com/derbytheatre/api/v3/events', { status: 503, body: '' })
    assert.match((await run('derbytheatre', 'failed')).error, /HTTP 503/)
    await run('nottinghamplayhouse')
    assert.deepEqual(state(), before)
  })
  test('a performance missing from a full read keeps its status and is reported by name', async () => {
    on('derbytheatre', { 'Sister Act': [night(1, 100), night(2, 101)] }); await run('derbytheatre')
    on('derbytheatre', { 'Sister Act': [night(1, 100)] })
    const r = await run('derbytheatre')
    assert.equal(r.notOnSource.length, 1); assert.equal(r.cancelled, 0); assert.ok(events().every(e => e.status === 'upcoming'))
  })
  test('a show whose dates come back empty while it is still running is a failed read', async () => {
    on('derbytheatre', { 'Sister Act': [night(1, 100)] }); await run('derbytheatre')
    on('derbytheatre', { 'Sister Act': [] })
    const r = await run('derbytheatre', 'partial')
    assert.match(r.readFailures[0].why, /no dates/); assert.deepEqual(r.notOnSource, []); assert.equal(events()[0].status, 'upcoming')
  })
  test('one show fails to read: only what could be its own is left out of the report', async () => {
    on('derbytheatre', { 'Sister Act': [night(1, 100)], Dracula: [night(5, 110), night(6, 111)] }); await run('derbytheatre')
    on('derbytheatre', { 'Sister Act': 500, Dracula: [night(5, 110)] })
    const r = await run('derbytheatre', 'partial')
    assert.deepEqual(r.readFailures.map((f: any) => f.show), ['Sister Act']); assert.equal(r.notOnSource.length, 1); assert.match(r.notOnSource[0], /^Dracula/)
  })
  test('the theatre says cancelled: cancelled, with who said it. The theatre says it is on again: on again', async () => {
    on('derbytheatre', { 'Sister Act': [night(1, 100), night(2, 101)] }); await run('derbytheatre')
    on('derbytheatre', { 'Sister Act': [night(1, 100, { cancelled: true }), night(2, 101)] })
    assert.equal((await run('derbytheatre')).cancelled, 1)
    const off = events().find(e => e.details.spektrix.instance.startsWith('900101'))
    assert.equal(off.status, 'cancelled'); assert.equal(off.details.status_said.by, 'spektrix/derby_theatre')
    assert.equal((await run('derbytheatre')).written, 0, 'said again, nothing to write')
    on('derbytheatre', { 'Sister Act': [night(1, 100), night(2, 101)] }); await run('derbytheatre')
    assert.equal(off.status, 'upcoming'); assert.equal(off.details.status_said, undefined)
  })
  test('cancelled here with no record of why: not brought back, reported for a person', async () => {
    on('derbytheatre', { 'Sister Act': [night(1, 100)] }); await run('derbytheatre')
    events()[0].status = 'cancelled'
    const r = await run('derbytheatre')
    assert.equal(events()[0].status, 'cancelled'); assert.equal(r.onAtSourceButHeldOff.length, 1); assert.match(r.onAtSourceButHeldOff[0], /no record/)
  })
  test('a new page, title and time: the same row, the same address on our site, sold out stays sold out', async () => {
    on('derbytheatre', { 'Sister Act': [night(1, 100)] }); await run('derbytheatre')
    const [was] = state(); events()[0].status = 'sold_out'
    on('derbytheatre', { 'Sister Act The Musical': [night(1, 100, { startUtc: ukTime(100, '19:00').replace('Z', '') })] }); await run('derbytheatre')
    assert.equal(events().length, 1)
    const e = events()[0]
    assert.deepEqual([e.id, e.slug, e.status], [was[0], was[1], 'sold_out']); assert.equal(e.title, 'Sister Act The Musical'); assert.equal(Date.parse(e.start_date), Date.parse(ukTime(100, '19:00')))
  })
  test('rows stored before the full id was kept: found by address (Derby) or number (HOME), then given the full id', async () => {
    fx.db.tables.events = [event({ slug: 'home-old', title: 'Jurassic', venue_id: home.id, start_date: ukTime(100, '19:30'), source: 'home_manchester', source_url: 'https://tickets.homemcr.org/home/website/ChooseSeats.aspx?EventInstanceId=900101&resize=true', details: null })]
    on('home', { Jurassic: [night(1, 100), night(2, 101)] }); await run('home')
    assert.equal(events().length, 2); assert.equal(events()[0].slug, 'home-old'); assert.equal(events()[0].details.spektrix.instance, night(1, 100).id)
  })
  test('cut short after any write, the run says so, and the next one ends in the same place as an unbroken one', async () => {
    const shows = { 'Sister Act': [night(1, 100), night(2, 101), night(3, 102, { cancelled: true })], Dracula: [night(5, 110)] }
    const start = () => { fx.db.tables.events = [event({ slug: 'a', title: 'Sister Act', venue_id: derby.id, start_date: ukTime(100, '19:30'), source: 'derby_theatre', source_url: `https://derbytheatre.co.uk/event/old-page/#${night(1, 0).id}`, details: null }), event({ slug: 'c', title: 'Sister Act', venue_id: derby.id, start_date: ukTime(102, '19:30'), source: 'derby_theatre', source_url: `https://derbytheatre.co.uk/event/old-page/#${night(3, 0).id}`, details: null })] }
    const look = () => events().map(e => [e.slug, e.title, Date.parse(e.start_date), e.status, e.source_url]).sort()
    on('derbytheatre', shows); start(); await run('derbytheatre'); const whole = look()
    assert.equal(whole.length, 4)
    for (let n = 0; n < 4; n++) {
      start(); fx.db.fail.add(`events:write=${n}`)
      const r = await run('derbytheatre', 'partial'); assert.equal(r.writeFailures.length, 4 - n)
      fx.db.fail.clear(); await run('derbytheatre')
      assert.deepEqual(look(), whole, `cut after ${n}`)
    }
  })
  test('our own rows cannot be read: nothing is added or changed', async () => {
    on('derbytheatre', { 'Sister Act': [night(1, 100)] }); await run('derbytheatre'); const before = state()
    fx.db.fail.add('events'); assert.match((await run('derbytheatre', 'failed')).error, /could not read the rows we hold/)
    fx.db.fail.clear(); assert.deepEqual(state(), before)
  })
})

describe('council and tourism sites', () => {
  const at = (p: string) => `https://council.example/events/${p}`
  const ld = (title: string, start: string, o: any = {}) => ({ '@context': 'https://schema.org', '@type': 'Event', name: title, startDate: `${ukDay(start)}T${new Date(start).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })}:00`, eventStatus: `https://schema.org/${o.status ?? 'EventScheduled'}`, location: { '@type': 'Place', name: derby.name, address: { '@type': 'PostalAddress', streetAddress: '1 Fixture Street', addressLocality: 'Derby', postalCode: 'DE1 1AA' } } })
  const site = (pages: Record<string, any[] | number>) => {
    outside.set('https://council.example/sitemap.xml', { status: 200, body: `<?xml version="1.0"?><urlset>${Object.keys(pages).map(p => `<url><loc>${at(p)}</loc></url>`).join('')}</urlset>` })
    for (const [p, v] of Object.entries(pages)) outside.set(at(p), typeof v === 'number' ? { status: v, body: '' } : { status: 200, body: `<html><script type="application/ld+json">${JSON.stringify(v)}</script></html>` })
  }
  const run = async (action = 'refresh') => { fx.db.tables.local_event_urls = []; const r = await council.syncCouncilEvents({ key: 'derby', action, budgetMs: 20_000 }); noGaps(); return r.sources[0] }
  const mine = (p: string, o: any = {}) => event({ slug: `row-${p}`, title: 'The Fixture Players', venue_id: derby.id, start_date: ukTime(60, '19:30'), source: 'derby_council', source_url: at(p), details: null, ...o })

  test('page gone, and page unreadable: the event stays, and the two are counted apart', async () => {
    fx.db.tables.events = [mine('a'), mine('b', { title: 'Other Act' })]
    site({ a: 404, b: 500 })
    const s = await run()
    assert.deepEqual(events().map(e => e.status), ['upcoming', 'upcoming'])
    assert.deepEqual([s.gone, s.errors, s.cancelled, s.outcome], [1, 1, 0, 'partial'])
  })
  test('the page says cancelled: cancelled, with who said it; its own later "scheduled" undoes that', async () => {
    fx.db.tables.events = [mine('a')]
    site({ a: [ld('The Fixture Players', ukTime(60, '19:30'), { status: 'EventCancelled' })] }); await run()
    assert.equal(events()[0].status, 'cancelled'); assert.equal(events()[0].details.status_said.by, 'council/derby_council|derby')
    site({ a: [ld('The Fixture Players', ukTime(60, '19:30'))] }); await run()
    assert.equal(events()[0].status, 'upcoming')
  })
  test('a show its seller cancelled is not added again from a listing; one that only vanished is no obstacle', async () => {
    const seller = (o: any) => event({ slug: 'tm', title: 'The Fixture Players', venue_id: derby.id, start_date: ukTime(60, '19:30'), ticketmaster_id: 'T1', status: 'cancelled', details: null, ...o })
    site({ a: [ld('The Fixture Players', ukTime(60, '19:30'))] })
    fx.db.tables.events = [seller({})]
    assert.equal((await run()).sellerCancelled, 1); assert.equal(events().length, 1)
    fx.db.tables.events = [seller({ details: { removed_from_ticketmaster_at: '2026-12-01' } })]
    await run(); assert.equal(events().length, 2)
  })
  test('a start set by hand, or found on the seller\'s page, is not moved back by the listing; a new day is followed', async () => {
    fx.db.tables.events = [mine('a', { start_date: ukTime(60, '20:30'), details: { time_source: 'booking-page' } })]
    site({ a: [ld('The Fixture Players', ukTime(60, '08:00'))] }); await run()
    assert.equal(Date.parse(events()[0].start_date), Date.parse(ukTime(60, '20:30')))
    site({ a: [ld('The Fixture Players', ukTime(67, '19:30'))] }); await run()
    assert.equal(Date.parse(events()[0].start_date), Date.parse(ukTime(67, '19:30')))
  })
  // One performance is stored under the bare page address: whichever the page reader meets first. Both orders are tried, so
  // the one that passes is that one in one of them.
  for (const order of ['earliest first', 'latest first']) test(`a page with several performances (${order}): when one has passed, the others keep their own rows`, async () => {
    const nights = [40, 41, 42].map(d => ukTime(d, '19:30')), list = (n: string[]) => (order === 'latest first' ? [...n].reverse() : n).map(x => ld('Snow White', x))
    site({ a: list(nights) }); await run()
    const look = () => events().map(e => [e.id, e.slug, Date.parse(e.start_date)]), before = look()
    assert.equal(before.length, 3)
    site({ a: list(nights.slice(1)) }); await run()
    assert.deepEqual(look(), before, 'nothing written over, nothing listed twice')
    site({ a: list(nights.slice(2)) }); await run()
    assert.deepEqual(look(), before, 'also when one is left')
  })
  test('one event on a page that is rescheduled moves its row', async () => {
    fx.db.tables.events = [mine('a')]; site({ a: [ld('The Fixture Players', ukTime(70, '19:30'))] }); await run()
    assert.equal(events().length, 1); assert.equal(Date.parse(events()[0].start_date), Date.parse(ukTime(70, '19:30')))
  })
  test('what we hold cannot be read: the source fails, nothing is written; a refused write is counted', async () => {
    fx.db.tables.events = [mine('a', { status: 'cancelled' })]; site({ a: [ld('The Fixture Players', ukTime(60, '19:30'))], b: [ld('Another Act', ukTime(61, '19:30'))] })
    fx.db.fail.add('events'); assert.equal((await run()).outcome, 'failed'); fx.db.fail.clear()
    assert.equal(events().length, 1); assert.equal(events()[0].status, 'cancelled')
    fx.db.fail.add('events:write=0'); const s = await run(); assert.equal(s.outcome, 'partial'); assert.equal(s.writeErrors, 2)
  })
  test('the same run again writes no new rows and changes no status', async () => {
    site({ a: [ld('The Fixture Players', ukTime(60, '14:30')), ld('The Fixture Players', ukTime(60, '19:30'))], b: [ld('Another Act', ukTime(61, '19:30'))] })
    const s = await run(); assert.equal(events().length, 3); assert.equal(s.outcome, 'ok')
    const look = () => events().map(e => [e.id, e.slug, e.status, e.source_url, Date.parse(e.start_date)]); const once = look()
    await run(); assert.deepEqual(look(), once)
  })
})
