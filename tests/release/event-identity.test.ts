// Stage 3 (31 Dec 2026): the live data faults, run through the REAL importers, matchers and merge job.
// knownFailure = today's behaviour is still wrong. Each turns into an ordinary test when its importer moves onto the shared
// rules (docs/stabilisation/stage-3-event-identity.md has the order). The plain tests are what must keep working meanwhile.
import test, { before, beforeEach, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { startFixtureDb } from './support/fixture-db.mjs'
import { event, venue, ukTime, ukDay } from './support/rows.mjs'
import { views } from './support/site-fixtures.mjs'
import { knownFailure } from './support/known-failure.ts'

/* eslint-disable @typescript-eslint/no-explicit-any */
let fx: any, spektrix: any, feed: any, council: any, stubhub: any, seeTickets: any, merge: any, tm: any, admin: any
const outside = new Map<string, { status: number; body: string }>()
const realFetch = globalThis.fetch
const LIVE = ['upcoming', 'on_sale', 'sold_out']
const live = () => fx.db.tables.events.filter((e: any) => LIVE.includes(e.status) && !e.merged_into)
const noGaps = () => assert.deepEqual(fx.db.unsupported, [], 'the fixture database did not understand a query')
const derby = venue({ id: '00000000-0000-4000-8000-0000000000d1', name: 'Derby Theatre', slug: 'derby-theatre-derby' })
const palladium = venue({ id: '00000000-0000-4000-8000-0000000000d2', name: 'London Palladium', slug: 'london-palladium-london', city: 'London', postcode: 'W1F 7TF', address: '8 Argyll Street', lat: 51.5146, lng: -0.1405 })
const richmond = venue({ id: '00000000-0000-4000-8000-0000000000d3', name: 'Richmond Theatre', slug: 'richmond-theatre-london', city: 'London', postcode: 'TW9 1QJ', address: 'The Green', lat: 51.4622, lng: -0.3036 })

before(async () => {
  fx = await startFixtureDb({ tables: {}, views, rpc: { refresh_event_canonical: () => 0 } })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: fx.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture', SUPABASE_SERVICE_ROLE_KEY: 'fixture' })
  globalThis.fetch = async (input: any, init?: any) => {
    const url = String(input?.url ?? input)
    if (url.startsWith(fx.url)) return realFetch(input, init)
    const page = outside.get(url)
    return new Response(page?.body ?? 'not found', { status: page?.status ?? 404 })
  }
  spektrix = await import('@/lib/spektrixImport'); feed = await import('@/lib/feedEventImport'); council = await import('@/lib/councilEvents')
  stubhub = await import('@/lib/stubhubCatalogue'); seeTickets = await import('@/lib/seeTicketsMatching'); merge = await import('@/lib/venueFamilyMerge')
  tm = await import('@/lib/ticketmaster'); admin = (await import('@/lib/supabase/admin')).createAdminClient()
})
after(async () => { globalThis.fetch = realFetch; await fx.close() })
beforeEach(() => {
  outside.clear(); fx.db.fail.clear(); fx.db.writes.length = 0; fx.db.unsupported.length = 0
  fx.db.tables = {
    venues: [derby, palladium, richmond].map(v => ({ ...v })), events: [], artists: [], event_artists: [], local_event_urls: [], sync_log: [], event_merge_reviews: [], listing_hides: [], event_canonical_map: [],
    feed_import_state: [{ id: 1, mode: 'live', max_per_run: 50, gigsberg_mode: 'off', see_tickets_mode: 'live', stubhub_mode: 'live' }], council_sync_state: [{ id: 1, mode: 'live', max_removals_per_run: 50 }],
    see_tickets_catalogue_events: [], stubhub_catalogue_events: [], gigsberg_catalogue_events: [], gigsberg_event_links: [], user_favorites: [], event_reminders: [], stubhub_catalogue_state: [], see_tickets_match_state: [],
    local_event_sources: [{ id: 's1', key: 'derby', city: 'Derby', label: 'Derby', event_source: 'derby_council', base_url: 'https://council.example', discovery: 'sitemap', discovery_url: '/sitemap.xml', detail_pattern: '/events/', sitemap_child_pattern: null, page_param: null, page_size: null, max_pages: 1, max_details_per_run: 100, parser: 'jsonld', enabled: true, last_run_at: null, last_stats: null }],
  }
})

describe('Sister Act, Derby Theatre (Spektrix)', () => {
  const api = 'https://system.spektrix.com/derbytheatre/api/v3', nights = Array.from({ length: 7 }, (_, i) => ({ id: `90201${i}AKQVRLDCKCRTGTNG`, start: `${ukDay(ukTime(120 + i, '19:30'))}T19:30:00`, startUtc: ukTime(120 + i, '19:30').replace('Z', '') }))
  const theatre = (slug: string, instancesStatus = 200) => {
    outside.set(`${api}/events`, { status: 200, body: JSON.stringify([{ id: 'E1', name: 'Sister Act', attribute_ThirdPartyListings: true, lastInstanceDateTime: nights[6].startUtc }, { id: 'E2', name: 'The Fixture Players', attribute_ThirdPartyListings: true, lastInstanceDateTime: nights[6].startUtc }]) })
    outside.set('https://derbytheatre.co.uk/event-sitemap.xml', { status: 200, body: `<?xml version="1.0"?><urlset><url><loc>https://derbytheatre.co.uk/event/${slug}/</loc></url><url><loc>https://derbytheatre.co.uk/event/the-fixture-players/</loc></url></urlset>` })
    outside.set(`${api}/events/E1/instances`, { status: instancesStatus, body: JSON.stringify(nights) })
    outside.set(`${api}/events/E2/instances`, { status: 200, body: JSON.stringify(Array.from({ length: 14 }, (_, i) => ({ id: `80301${String(i).padStart(2, '0')}AKQVRLDCKCRTGTNG`, start: '', startUtc: ukTime(140 + i, '19:30').replace('Z', '') }))) })
  }
  const run = async (outcome = 'ok') => { const r = await spektrix.importSpektrixVenues({ client: 'derbytheatre' }); noGaps(); assert.equal(r.venues[0].outcome, outcome, JSON.stringify(r.venues[0])); return r.venues[0] }
  const act = () => live().filter((e: any) => e.title === 'Sister Act')

  test('the import lists every performance, and a second run adds and cancels nothing', async () => {
    theatre('sister'); await run()
    const first = live().map((e: any) => e.id).sort()
    assert.equal(first.length, 21)
    assert.equal((await run()).cancelled, 0)
    assert.deepEqual(live().map((e: any) => e.id).sort(), first)
  })
  test('BL-13: a theatre moves the show to a new page: the 7 performances stay listed', async () => {
    theatre('sister'); await run()
    const ids = act().map((e: any) => e.id).sort()
    theatre('sister-act'); await run()
    assert.deepEqual(act().map((e: any) => e.id).sort(), ids, 'the same 7 rows')
    assert.ok(act().every((e: any) => e.source_url.includes('/event/sister-act/#') && e.own_ticket_url.endsWith('/event/sister-act/')), 'and they follow the show to its new page')
  })
  test('BL-14: one show\'s dates cannot be read tonight: nothing is cancelled', async () => {
    theatre('sister'); await run()
    theatre('sister', 500)
    const r = await run('partial')
    assert.equal(act().length, 7); assert.equal(r.ok, false)
    assert.deepEqual(r.readFailures, [{ show: 'Sister Act', why: 'HTTP 500' }]); assert.deepEqual(r.notOnSource, [])
  })
})

describe('Cinderella, London Palladium (StubHub)', () => {
  const T = 'Cinderella Pantomime London', day = ukDay(ukTime(20, '14:30'))
  const row = (id: string, time: string) => ({ id, name: T, event_date: day, event_time: time, venue: 'London Palladium', city: 'London', url: `https://www.stubhub.co.uk/cinderella-london-tickets/event/${id}/`, parent_name: 'Cinderella', category: 'theater', labels: ['Theater'], image_url: null, min_price_usd: 80, gone_at: null, matched_event_id: null, match_status: 'no_match', updated_at: new Date().toISOString() })
  const matinee = () => event({ slug: 'cinderella-mat', title: T, venue_id: palladium.id, start_date: ukTime(20, '14:30'), source: 'stubhub', source_url: row('901001', '').url, stubhub_url: row('901001', '').url, category: 'theatre' })

  knownFailure('BL-15', 'the evening\'s ticket link is not put on the matinee page', async () => {
    fx.db.tables.events = [matinee()]
    fx.db.tables.stubhub_catalogue_events = [row('901002', '19:30')]
    await stubhub.matchStubHubCatalogue({ full: true })
    noGaps()
    assert.notEqual(fx.db.tables.stubhub_catalogue_events[0].match_status, 'auto_matched', 'five hours apart costs only 0.1 of the score, so the 19:30 row is matched to the 14:30 page and never gets its own')
  })
  knownFailure('BL-16', 'a Cinderella in another London theatre does not stop the Palladium\'s being listed', async () => {
    fx.db.tables.events = [event({ slug: 'cinderella-richmond', title: T, venue_id: richmond.id, start_date: ukTime(20, '14:30'), ticketmaster_id: 'R1', tickets_url: 'https://www.ticketmaster.co.uk/event/R1' })]
    fx.db.tables.stubhub_catalogue_events = [row('901001', '14:30')]
    const r = await feed.importFeedEvents({ deadlineMs: Date.now() + 30_000 }); noGaps()
    assert.equal(r.stubhub.errors, 0)
    assert.equal(live().length, 2, 'the same title anywhere in the town that day counts as a duplicate, whatever the theatre')
  })
})

knownFailure('BL-15', 'See Tickets: the evening\'s link is not put on the matinee page', async () => {
  fx.db.tables.events = [event({ slug: 'auton-mat', title: 'Rob Auton', venue_id: derby.id, start_date: ukTime(40, '15:30'), ticketmaster_id: 'A1', tickets_url: 'https://www.ticketmaster.co.uk/event/A1' })]
  fx.db.tables.see_tickets_catalogue_events = [{ id: 'st-eve', name: 'Rob Auton', event_date: ukDay(ukTime(40, '20:00')), event_time: '20:00', venue: 'Derby Theatre', city: 'Derby', primary_artist: 'Rob Auton', second_artist: null, url: 'https://www.seetickets.com/tour/st-eve', gone_at: null, matched_event_id: null, match_status: 'no_match', updated_at: new Date().toISOString() }]
  await seeTickets.matchSeeTicketsCatalogue(true)
  noGaps()
  assert.notEqual(fx.db.tables.see_tickets_catalogue_events[0].match_status, 'auto_matched', 'the time gap is not a reason to refuse')
})

test('BL-17: YONEX badminton: a tourism page that disappears does not cancel the event', async () => {
  fx.db.tables.events = [event({ slug: 'yonex', title: 'YONEX All England Badminton', venue_id: derby.id, start_date: ukTime(60, '10:00'), source: 'derby_council', source_url: 'https://council.example/events/yonex' })]
  await council.syncCouncilEvents({ key: 'derby', action: 'clean', budgetMs: 20_000 })   // the page answers 404
  noGaps()
  assert.notEqual(fx.db.tables.events[0].status, 'cancelled', 'nobody said it was cancelled')
})

describe('different shows are never joined by the nightly merge', () => {
  const cathedral = { venue_id: derby.id }
  const kept = async (...rows: any[]) => { fx.db.tables.events = rows; await merge.mergeVenueFamilyDuplicates({ dryRun: false }); noGaps(); return live().length }
  // The merge compares act names with everything after the first ":" or " - " dropped: "candlelight" = "candlelight".
  knownFailure('BL-12', 'Queen and Adele by candlelight, one night, one building', async () => {
    assert.equal(await kept(event({ slug: 'q', title: 'Candlelight: A Tribute to Queen', ...cathedral, ticketmaster_id: 'Q' }), event({ slug: 'a', title: 'Candlelight: A Tribute to Adele', ...cathedral, ticketmaster_id: 'A', source: null })), 2)
  })
  test('Wales v England: the men\'s and the women\'s match', async () => {
    assert.equal(await kept(event({ slug: 'm', title: 'Wales v England', ...cathedral, category: 'sports', ticketmaster_id: 'M', start_date: ukTime(65, '16:40') }), event({ slug: 'w', title: 'Wales Women v England Women', ...cathedral, category: 'sports', ticketmaster_id: 'W', start_date: ukTime(100, '14:45') })), 2)
  })
  knownFailure('BL-12', 'Twist Museum: peak, standard and flexible entry at one time', async () => {
    assert.equal(await kept(...['PEAK', 'STANDARD', 'Flexible Entry'].map((k, i) => event({ slug: `t${i}`, title: `Twist Museum - London's Home of Illusions ${k}`, ...cathedral, ticketmaster_id: `T${i}` }))), 3)
  })
})

describe('Ticketmaster dates', () => {
  const show = (start: any) => ({ id: 'vvTWIST00001', name: 'Twist Museum STANDARD', url: 'https://www.ticketmaster.co.uk/event/vvTWIST00001', dates: { start, status: { code: 'onsale' } }, _embedded: { venues: [{ id: 'KTM1', name: 'Derby Theatre', city: { name: 'Derby' }, country: { countryCode: 'GB' }, postalCode: 'DE1 1AA' }] } })
  const store = async (start: any) => { const r = await tm.processEvent(admin, show(start), 'other', new Map(), new Map(), new Map()); noGaps(); assert.notEqual(r, 'error'); return fx.db.tables.events[0].start_date as string }
  const day = ukDay(ukTime(90, '12:00'))
  test('an ordinary listing keeps its start', async () => assert.equal(Date.parse(await store({ localDate: day, localTime: '19:30:00', dateTime: ukTime(90, '19:30') })), Date.parse(ukTime(90, '19:30'))))
  knownFailure('BL-18', 'no start time given: 7pm is not made up', async () => {
    const got = await store({ localDate: day, noSpecificTime: true })
    assert.doesNotMatch(got, /T19:00/, 'the import writes 19:00 when Ticketmaster gives none')
  })
  knownFailure('BL-19', 'Twist Museum: the promoter\'s own date wins over a dateTime in the wrong time zone', async () => {
    const got = await store({ localDate: day, dateTime: new Date(Date.parse(ukTime(90, '00:00')) - 3_600_000).toISOString(), noSpecificTime: true })
    assert.equal(ukDay(got), day, 'it is stored as 23:00 the evening before')
  })
})
