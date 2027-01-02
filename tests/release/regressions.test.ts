// Known faults and hard-won rules, run through the REAL importer, merge and lookup code against an in-memory database.
import test, { before, beforeEach, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { startFixtureDb } from './support/fixture-db.mjs'
import { event, venue, ukTime, ukDay } from './support/rows.mjs'
import { views } from './support/site-fixtures.mjs'
import { knownFailure } from './support/known-failure.ts'

/* eslint-disable @typescript-eslint/no-explicit-any */
let fx: any
const outside = new Map<string, { status: number; body: string }>()   // pretend council web pages
const realFetch = globalThis.fetch
let feed: any, council: any, merge: any, news: any, publicDb: any, dbResult: any, critical: any, pools: any
const hall = venue({ id: '00000000-0000-4000-8000-0000000000a1' })
const LIVE = ['upcoming', 'on_sale', 'sold_out']
const live = () => fx.db.tables.events.filter((e: any) => LIVE.includes(e.status) && !e.merged_into)

before(async () => {
  fx = await startFixtureDb({ tables: {}, views, rpc: { refresh_event_canonical: () => 0 } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = fx.url
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'fixture'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture'
  process.env.SELLER_IMPORT = 'live'
  globalThis.fetch = async (input: any, init?: any) => {
    const url = String(input?.url ?? input)
    if (url.startsWith(fx.url)) return realFetch(input, init)
    const page = outside.get(url)
    return new Response(page?.body ?? 'not found', { status: page?.status ?? 404 })
  }
  feed = await import('@/lib/feedEventImport')
  council = await import('@/lib/councilEvents')
  merge = await import('@/lib/venueFamilyMerge')
  news = await import('@/lib/newsStoriesData')
  dbResult = await import('@/lib/dbResult')
  critical = await import('@/lib/criticalRead')
  pools = await import('@/lib/eventPools')
  publicDb = (await import('@/lib/supabase/public')).createPublicClient()
})
after(async () => { globalThis.fetch = realFetch; await fx.close() })
beforeEach(() => {
  outside.clear(); fx.db.fail.clear(); fx.db.writes.length = 0; fx.db.unsupported.length = 0
  fx.db.tables = {
    venues: [{ ...hall }], events: [], artists: [], event_artists: [], local_event_urls: [], sync_log: [], event_merge_reviews: [], listing_hides: [], event_canonical_map: [], news_stories: [],
    feed_import_state: [{ id: 1, mode: 'live', max_per_run: 50, gigsberg_mode: 'off', see_tickets_mode: 'live', stubhub_mode: 'live' }],
    council_sync_state: [{ id: 1, mode: 'live', max_removals_per_run: 50 }],
    see_tickets_catalogue_events: [], stubhub_catalogue_events: [], gigsberg_catalogue_events: [], gigsberg_event_links: [], user_favorites: [], event_reminders: [],
    local_event_sources: [{ id: 's1', key: 'derby', city: 'Derby', label: 'Derby', event_source: 'derby_council', base_url: 'https://council.example', discovery: 'sitemap', discovery_url: '/sitemap.xml', detail_pattern: '/events/', sitemap_child_pattern: null, page_param: null, page_size: null, max_pages: 1, max_details_per_run: 100, parser: 'jsonld', enabled: true, last_run_at: null, last_stats: null }],
  }
})
const noGaps = () => assert.deepEqual(fx.db.unsupported, [], 'the fixture database did not understand a query')

const start = ukTime(60, '19:30')
const seeRow = (o: any) => ({ id: 'st1', name: 'The Fixture Players', event_date: ukDay(start), event_time: '19:30', venue: hall.name, city: 'Derby', venue_address: '1 Fixture Street, Derby, DE1 1AA', genre: 'THEATRE', primary_artist: 'The Fixture Players', second_artist: null, feed_description: null, search_price: '20', min_price: '20', max_price: '30', url: 'https://www.seetickets.com/tour/st1', gone_at: null, matched_event_id: null, match_status: 'no_match', ...o })
const stubRow = (o: any) => ({ id: '900001', name: 'The Fixture Players', event_date: ukDay(start), event_time: '19:30', venue: hall.name, city: 'Derby', url: 'https://www.stubhub.co.uk/fixture-players-derby-tickets/event/900001/', parent_name: 'The Fixture Players', category: 'theater', labels: ['Theater'], image_url: null, min_price_usd: 50, gone_at: null, matched_event_id: null, match_status: 'no_match', ...o })
const runImport = async () => { const r = await feed.importFeedEvents({ deadlineMs: Date.now() + 30_000 }); noGaps(); return r }

describe('two genuine performances of one show on one day', () => {
  const matinee = event({ slug: 'players-matinee', title: 'The Fixture Players', venue_id: hall.id, start_date: ukTime(60, '14:30'), ticketmaster_id: 'TM1', tickets_url: 'https://www.ticketmaster.co.uk/event/TM1' })
  const evening = event({ slug: 'players-evening', title: 'The Fixture Players', venue_id: hall.id, start_date: ukTime(60, '19:30'), ticketmaster_id: 'TM2', tickets_url: 'https://www.ticketmaster.co.uk/event/TM2' })

  test('the nightly duplicate merge keeps both, each with its own link', async () => {
    fx.db.tables.events = [{ ...matinee }, { ...evening }]
    const r = await merge.mergeVenueFamilyDuplicates({ dryRun: false })
    noGaps()
    assert.equal(r.duplicatesMerged, 0)
    assert.deepEqual(live().map((e: any) => e.tickets_url).sort(), [matinee.tickets_url, evening.tickets_url])
  })

  test('BL-05: a matinee and an evening sold only by See Tickets both get a page', async () => {
    fx.db.tables.see_tickets_catalogue_events = [seeRow({ id: 'st-mat', event_time: '14:30', url: 'https://www.seetickets.com/tour/st-mat' }), seeRow({ id: 'st-eve', url: 'https://www.seetickets.com/tour/st-eve' })]
    const r = await runImport()
    assert.equal(r.see_tickets.errors, 0)
    assert.equal(live().length, 2, 'the second performance is skipped as a duplicate: the import compares the day, not the time')
  })
})

describe('one show recorded by several sellers', () => {
  const tm = event({ slug: 'players-tm', title: 'The Fixture Players', venue_id: hall.id, start_date: start, ticketmaster_id: 'TM1', tickets_url: 'https://www.ticketmaster.co.uk/event/TM1' })
  const st = event({ slug: 'players-st', title: 'The Fixture Players', venue_id: hall.id, start_date: start, source: 'see_tickets', source_url: 'https://www.seetickets.com/tour/st1', see_tickets_affiliate_url: 'https://www.seetickets.com/tour/st1' })
  const gb = event({ slug: 'players-gb', title: 'The Fixture Players', venue_id: hall.id, start_date: start, source: 'gigsberg', source_url: 'https://www.gigsberg.com/e/1', gigsberg_affiliate_url: 'https://www.gigsberg.com/e/1', gigsberg_inventory_status: 'available', resale_from: 45 })
  const sh = event({ slug: 'players-sh', title: 'The Fixture Players', venue_id: hall.id, start_date: start, source: 'stubhub', source_url: 'https://www.stubhub.co.uk/x/event/900001/', stubhub_url: 'https://www.stubhub.co.uk/x/event/900001/', stubhub_from: 60 })

  test('merging leaves one listing that carries every seller link and its price', async () => {
    fx.db.tables.events = [tm, st, gb, sh].map(e => ({ ...e }))
    await merge.mergeEventsInto(tm.id, [st.id, gb.id, sh.id])
    noGaps()
    assert.equal(live().length, 1)
    const kept = live()[0]
    assert.equal(kept.id, tm.id)
    assert.equal(kept.tickets_url, tm.tickets_url)
    assert.equal(kept.see_tickets_affiliate_url, st.see_tickets_affiliate_url)
    assert.equal(kept.gigsberg_affiliate_url, gb.gigsberg_affiliate_url)
    assert.equal(kept.stubhub_url, sh.stubhub_url)
    assert.deepEqual([kept.resale_from, kept.stubhub_from], [45, 60])
    assert.equal(fx.db.tables.events.length, 4, 'copies are kept as redirects, never deleted')
  })

  test('a duplicate that is only grouped (not merged) still offers its See Tickets and Gigsberg links', async () => {
    const { buildSiblingOffers } = await import('@/lib/eventOffers')
    const offers = buildSiblingOffers(tm as any, [st, gb].map(e => ({ ...e, is_package: false })) as any)
    assert.deepEqual(offers.map(o => o.url).sort(), [gb.gigsberg_affiliate_url, st.see_tickets_affiliate_url].sort())
  })

  knownFailure('BL-06', 'a duplicate that is only grouped (not merged) still offers its StubHub link', async () => {
    const { buildSiblingOffers } = await import('@/lib/eventOffers')
    const offers = buildSiblingOffers(tm as any, [{ ...sh, is_package: false }] as any)
    assert.ok(offers.some(o => o.url === sh.stubhub_url), 'buildSiblingOffers has no StubHub (or Theatre Tickets Direct) case, so the link is lost')
  })
})

describe('a cancelled show listed again by a secondary feed', () => {
  const cancelled = event({ slug: 'players-tm', title: 'The Fixture Players', venue_id: hall.id, start_date: start, ticketmaster_id: 'TM1', tickets_url: 'https://www.ticketmaster.co.uk/event/TM1', status: 'cancelled' })
  const page = 'https://council.example/events/players'
  const listing = (status: string) => `<html><script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'TheaterEvent', name: 'The Fixture Players', startDate: `${ukDay(start)}T19:30:00`, eventStatus: `https://schema.org/${status}`, location: { '@type': 'Place', name: hall.name, address: { '@type': 'PostalAddress', streetAddress: '1 Fixture Street', addressLocality: 'Derby', postalCode: 'DE1 1AA' } } })}</script></html>`
  const councilSite = (status = 'EventScheduled') => {
    outside.set('https://council.example/sitemap.xml', { status: 200, body: `<?xml version="1.0"?><urlset><url><loc>${page}</loc></url></urlset>` })
    outside.set(page, { status: 200, body: listing(status) })
  }

  test('control: the same StubHub row IS skipped while the Ticketmaster show is live', async () => {
    fx.db.tables.events = [{ ...cancelled, status: 'upcoming' }]
    fx.db.tables.stubhub_catalogue_events = [stubRow({})]
    await runImport()
    assert.equal(live().length, 1)
  })

  test('BL-03a: StubHub does not bring back a show Ticketmaster cancelled', async () => {
    fx.db.tables.events = [{ ...cancelled }]
    fx.db.tables.stubhub_catalogue_events = [stubRow({})]
    const r = await runImport()
    assert.equal(r.stubhub.errors, 0)
    assert.equal(live().length, 0, 'the import only knows live shows, so a cancelled one looks new and gets a fresh "upcoming" page')
  })

  // Acceptance for step 3C, through the real import: the tour Ticketmaster cancelled while StubHub copies stayed on sale.
  const tourDates = [['Brighton', 'Brighton Centre', '107672147'], ['Cardiff', 'Utilita Arena Cardiff', '107672148'], ['Glasgow', 'OVO Hydro', '107674046'], ['London', 'The O2', '107672151']]
  const tour = (copies: boolean) => {
    fx.db.tables.venues = tourDates.map(([city, name], i) => venue({ id: `00000000-0000-4000-8000-0000000000b${i}`, name, city }))
    const at = (i: number) => ukTime(110 + i, '18:30')
    fx.db.tables.events = tourDates.flatMap(([city, , id], i) => [
      event({ slug: `hearsay-tm-${i}`, title: "Hear'Say / Liberty X - Popstars: The Originals", venue_id: fx.db.tables.venues[i].id, start_date: at(i), ticketmaster_id: `HS${i}`, status: 'cancelled' }),
      ...(copies ? [event({ slug: `hear-say-liberty-x-${city}-sh${id}`, title: "Hear'Say & Liberty X", venue_id: fx.db.tables.venues[i].id, start_date: at(i), source: 'stubhub', source_url: `https://www.stubhub.co.uk/hear-say-${city}/event/${id}/`, status: 'on_sale' })] : []),
    ])
    fx.db.tables.stubhub_catalogue_events = tourDates.map(([city, name, id], i) => stubRow({ id, name: `Hear'Say & Liberty X ${city}`, parent_name: "Hear'Say", venue: name, city, event_date: ukDay(at(i)), event_time: '18:30', url: `https://www.stubhub.co.uk/hear-say-${city}/event/${id}/` }))
  }
  test("BL-03a: Hear'Say & Liberty X: StubHub does not bring back a tour Ticketmaster cancelled", async () => {
    tour(false); const r = await runImport(); assert.equal(r.stubhub.errors, 0); assert.equal(live().length, 0, `${live().length} of 4 cancelled dates are on sale again`)
  })
  test("BL-21: Hear'Say & Liberty X: StubHub copies already on sale go off with the tour", async () => {
    tour(true); await (await import('@/lib/sellerJobs')).matchSeller('stubhub'); await runImport(); assert.equal(live().length, 0, `${live().length} of 4 copies are still on sale`)
  })

  test('BL-03b: a tourism site does not switch our cancelled copy back to upcoming', async () => {
    fx.db.tables.events = [{ ...cancelled }, event({ slug: 'players-council', title: 'The Fixture Players', venue_id: hall.id, start_date: start, source: 'derby_council', source_url: page, status: 'cancelled' })]
    councilSite()
    const r = await council.syncCouncilEvents({ key: 'derby', budgetMs: 20_000 })
    noGaps()
    assert.equal(r.sources[0].fetched, 1, 'the council page was read')
    assert.equal(live().length, 0, 'the council upsert writes status back over the cancellation (Trainspotting, Bradford, 13 Feb)')
  })

  test('a page the tourism site itself marks cancelled is stored as cancelled', async () => {
    councilSite('EventCancelled')
    await council.syncCouncilEvents({ key: 'derby', budgetMs: 20_000 })
    noGaps()
    assert.equal(live().length, 0)
  })

  test('BL-04: when most pages of a tourism site vanish at once, nothing is cancelled', async () => {
    const urls = Array.from({ length: 14 }, (_, i) => `https://council.example/events/show-${i}`)
    fx.db.tables.events = urls.map((source_url, i) => event({ slug: `show-${i}`, title: `Fixture Act ${i}`, venue_id: hall.id, start_date: ukTime(30 + i, '19:30'), source: 'derby_council', source_url }))
    const r = await council.syncCouncilEvents({ key: 'derby', action: 'clean', budgetMs: 20_000 })   // every page answers 404
    noGaps()
    assert.match(r.sources[0].detail ?? '', /nothing removed/, 'the safety stop fired')
    assert.equal(live().length, 14, 'the first 9 shows are cancelled before the safety stop starts counting at 10')
  })
})

describe('a temporary database error is never "this page does not exist"', () => {
  const story = { id: '00000000-0000-4000-8000-0000000000c1', slug: 'fixture-story', headline: 'Fixture', template_headline: 'Fixture', standfirst: 'Fixture', status: 'published', is_headline: true, published_at: new Date().toISOString(), event_ids: [] }

  test('the shared lookup retries, then throws; only "no rows" means missing', async () => {
    fx.db.fail.add('events')
    await assert.rejects(dbResult.withDbRetry(() => publicDb.from('events').select('id').eq('slug', 'x').single(), 'x', 2, 1), { name: 'DbUnavailableError' })
    fx.db.fail.clear()
    const r = await dbResult.withDbRetry(() => publicDb.from('events').select('id').eq('slug', 'x').single(), 'x', 2, 1)
    assert.equal(r.data, null)
    assert.equal(dbResult.isNoRows(r.error), true)
  })

  test('a news story that exists is found; one that does not is null', async () => {
    fx.db.tables.news_stories = [story]
    assert.equal((await news.fetchStory(publicDb, 'fixture-story'))?.slug, 'fixture-story')
    assert.equal(await news.fetchStory(publicDb, 'no-such-story'), null)
  })

  test('BL-02: a news story lookup that fails throws instead of saying "no such story"', async () => {
    fx.db.tables.news_stories = [story]
    fx.db.fail.add('news_stories')
    await assert.rejects(news.fetchStory(publicDb, 'fixture-story'), { name: 'DbUnavailableError' })
    fx.db.fail.clear()
    assert.equal((await news.fetchStory(publicDb, 'fixture-story'))?.slug, 'fixture-story')
  })

  // criticalRead (src/lib/criticalRead.ts) around the real list helpers, which turn a failed query into "nothing".
  describe('criticalRead', () => {
    const soon = event({ slug: 'soon', title: 'Soon', venue_id: hall.id, start_date: ukTime(3, '19:30') })
    const week = () => critical.criticalRead('week', (db: any) => pools.fetchEventsThisWeek(db, { city: 'Derby', limit: 10 }))

    test('control: the helper alone reports a failed query as an empty week', async () => {
      fx.db.tables.events = [soon]; fx.db.fail.add('listed_events_with_venue')
      assert.deepEqual(await pools.fetchEventsThisWeek(publicDb, { city: 'Derby', limit: 10 }), [])
    })
    for (const [name, mode] of [['an error', ''], ['a dropped connection', ':reset']]) test(`${name} throws, and the same read works once the database is back`, async () => {
      fx.db.tables.events = [soon]; fx.db.fail.add(`listed_events_with_venue${mode}`)
      await assert.rejects(week(), { name: 'DbUnavailableError' })
      fx.db.fail.clear()
      assert.deepEqual((await week()).map((e: any) => e.slug), ['soon'])
    })
    test('a genuinely empty week is an answer, not a failure', async () => { assert.deepEqual(await week(), []) })
    test('a failed duplicate lookup, which the helper hides, throws', async () => {
      fx.db.tables.events = [soon]; fx.db.fail.add('event_canonical_map')
      const listed = await import('@/lib/listedEvents')
      await assert.rejects(critical.criticalRead('dupes', (db: any) => listed.dropDuplicateEvents(db, [soon])), { name: 'DbUnavailableError' })
    })
    test('an old venue address: a failed lookup throws, no match is null, a match is found', async () => {
      const { findVenueBySlugStem } = await import('@/lib/venueSlugFix')
      const find = (slug: string) => critical.criticalRead('venue', (db: any) => findVenueBySlugStem(db, slug))
      assert.equal(await find('fixture-hall-bath'), hall.slug)
      assert.equal(await find('nowhere-at-all-bath'), null)
      fx.db.fail.add('venues')
      await assert.rejects(find('fixture-hall-bath'), { name: 'DbUnavailableError' })
    })
    test('a query that never answers fails once its time is up', async () => {
      fx.db.fail.add('events:hang')
      const guard = dbResult.createLookupGuard(2, 1)
      const quick = guard.wrap((input: any, init: any) => fetch(input, { ...init, signal: AbortSignal.timeout(80) }))
      const res = await quick(`${fx.url}/rest/v1/events?select=id`)
      assert.equal(res.status, 500)
      assert.match(guard.failure(), /timeout|aborted/i)
    })
    test('"no such row" and "past the last page" are answers; a slow first try is retried', async () => {
      const guard = dbResult.createLookupGuard(3, 1)
      let first = true
      const f = guard.wrap(async (input: any, init: any) => { if (first) { first = false; return new Response('{}', { status: 500 }) } return fetch(input, init) })
      assert.equal((await f(`${fx.url}/rest/v1/venues?select=id&slug=eq.none`, { headers: { accept: 'application/vnd.pgrst.object+json' } })).status, 406)
      assert.equal((await f(`${fx.url}/rest/v1/venues?select=id&offset=24&limit=24`, { headers: { prefer: 'count=exact' } })).status, 416)
      assert.equal(guard.failure(), null)
    })
    // The real client library against the four kinds of 406 / 416 reply.
    const one = (how: string) => critical.criticalRead('one', (db: any) => db.from('venues').select('id').eq('slug', how === 'none' ? 'none' : hall.slug)[how === 'maybe' ? 'maybeSingle' : 'single']())
    const listFrom = (from: number) => critical.criticalRead('list', (db: any) => db.from('venues').select('id', { count: 'exact' }).range(from, from + 23))
    test('zero rows is an answer; several rows is a failure, also when only the client library notices', async () => {
      assert.equal((await one('none')).data, null)
      assert.equal((await one('single')).data.id, hall.id)
      fx.db.fail.add('venues:multiple')
      await assert.rejects(one('single'), { name: 'DbUnavailableError', message: /contains 2 rows/ })
      await assert.rejects(one('maybe'), { name: 'DbUnavailableError', message: /multiple/ })
      await assert.rejects(dbResult.withDbRetry(() => publicDb.from('venues').select('id').eq('slug', hall.slug).maybeSingle(), 'x', 1), { name: 'DbUnavailableError' })
    })
    test('406 for a schema error is a failure', async () => {
      fx.db.fail.add('venues:schema')
      await assert.rejects(one('none'), { name: 'DbUnavailableError', message: /Invalid schema/ })
    })
    test('416 past the last page is an answer; 416 for an invalid range is a failure', async () => {
      assert.equal((await listFrom(24)).data, null)
      fx.db.fail.add('venues:range')
      await assert.rejects(listFrom(24), { name: 'DbUnavailableError', message: /Limit should be/ })
    })
    test('after one lookup fails for good, the rest are not sent', async () => {
      let sent = 0
      const guard = dbResult.createLookupGuard(2, 1)
      const f = guard.wrap(async () => { sent++; return new Response('{}', { status: 500 }) })
      await f('http://x'); await f('http://y'); await f('http://z')
      assert.equal(sent, 2)
    })
  })
})
