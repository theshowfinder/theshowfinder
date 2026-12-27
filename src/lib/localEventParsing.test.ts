import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  eveningIfAmTypo,
  parseAddressString, extractEventsJsonLd, startDateToIso, parseLocation, eventFromPage, parseSitemap, matchesDetailPattern,
  eventsFromPage, lastStart, pickPerformance, categoryFromSchema, chooseUrlsToFetch, pageId, mapSchemaStatus, isUkMidnight, startOfUkDayIso, isPastStart, parseRobots, robotsAllows, type LedgerRow,
} from './localEventParsing.ts'

const page = (json: unknown) => `<html><script type="application/ld+json">${JSON.stringify(json)}</script></html>`

test('finds an Event inside @graph and accepts subtypes', () => {
  const html = page({ '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage' }, { '@type': 'MusicEvent', name: 'Gig', startDate: '2026-11-01T20:00:00Z' }] })
  assert.equal(extractEventsJsonLd(html).length, 1)
})

test('ignores pages with no Event and events with no start date', () => {
  assert.equal(extractEventsJsonLd(page({ '@type': 'Article', name: 'x' })).length, 0)
  assert.equal(extractEventsJsonLd(page({ '@type': 'Event', name: 'x' })).length, 0)
  assert.equal(extractEventsJsonLd('<script type="application/ld+json">{broken</script>').length, 0)
})

test('start dates with no zone are UK wall-clock time (BST and GMT)', () => {
  assert.equal(startDateToIso('2026-10-24T19:30:00'), '2026-10-24T18:30:00.000Z')   // BST
  assert.equal(startDateToIso('2026-11-07T19:30:00'), '2026-11-07T19:30:00.000Z')   // GMT
  assert.equal(startDateToIso('2026-10-24T00:00:00Z'), '2026-10-23T23:00:00.000Z')   // date only written as UTC midnight -> UK midnight (BST)
  assert.equal(startDateToIso('2026-10-24T19:30:00+01:00'), '2026-10-24T18:30:00.000Z')   // a real time with an offset is kept
  assert.equal(startDateToIso('2026-10-24T19:30:00+01:00'), '2026-10-24T18:30:00.000Z')
  assert.equal(startDateToIso('2026-10-24T19:30:00Z'), '2026-10-24T19:30:00.000Z')
})

test('a bare date lands at midnight UK time (= "time not known"), so no made-up time is shown', () => {
  assert.equal(startDateToIso('2026-07-04'), '2026-07-03T23:00:00.000Z')   // BST
  assert.equal(startDateToIso('2026-12-04'), '2026-12-04T00:00:00.000Z')   // GMT
  assert.equal(startDateToIso('2026-10-30 18:30:00'), '2026-10-30T18:30:00.000Z')   // no zone, GMT day
  assert.equal(startDateToIso('2026-10-22 14:00:00 +0100'), '2026-10-22T13:00:00.000Z')
  assert.equal(startDateToIso(''), null)
})

test('midnight UK means the time is not known; such events stay current all day', () => {
  assert.ok(isUkMidnight('2026-07-03T23:00:00.000Z'))
  assert.ok(isUkMidnight('2026-12-04T00:00:00.000Z'))
  assert.ok(!isUkMidnight('2026-12-04T12:00:00.000Z'))
  assert.equal(startOfUkDayIso(Date.parse('2026-07-04T15:00:00Z')), '2026-07-03T23:00:00.000Z')
  assert.equal(startOfUkDayIso(Date.parse('2026-12-04T15:00:00Z')), '2026-12-04T00:00:00.000Z')
  const now = Date.parse('2026-07-04T20:00:00Z')
  assert.equal(isPastStart('2026-07-03T23:00:00.000Z', now), false)    // today, no time: still on
  assert.equal(isPastStart('2026-07-02T23:00:00.000Z', now), true)     // yesterday
  assert.equal(isPastStart('2026-07-04T10:00:00.000Z', now), true)     // timed, 10 hours ago
  assert.equal(isPastStart('2026-07-04T18:00:00.000Z', now), false)    // timed, 2 hours ago
})

test('location accepts an object, an array or a plain string', () => {
  const l = parseLocation([{ name: 'The Hall &amp; Rooms', address: { streetAddress: '1 High St', addressLocality: 'Derby', postalCode: 'DE1 1AA' }, geo: { latitude: '52.9', longitude: '-1.4' } }])
  assert.deepEqual([l.venueName, l.city, l.postcode, l.lat, l.lng], ['The Hall & Rooms', 'Derby', 'DE1 1AA', 52.9, -1.4])
  assert.equal(parseLocation('Market Place').venueName, 'Market Place')
  assert.equal(parseLocation(undefined).venueName, null)
})

test('eventFromPage maps a typical tourist-board page', () => {
  const html = page({
    '@type': 'Event', name: 'Christmas Lights &amp; Market', startDate: '2026-11-20T17:00:00', image: ['/img/a.jpg'],
    eventStatus: 'https://schema.org/EventScheduled', location: { name: 'Castle Park', address: { addressLocality: 'Bristol' } },
    offers: [{ url: 'https://tickets.example.com/x' }], description: '<p>Lights on.</p>',
  })
  const ev = eventFromPage(html, 'https://visit.example.com/event/lights/123/', 'Bristol')!
  assert.equal(ev.title, 'Christmas Lights & Market')
  assert.equal(ev.startDate, '2026-11-20T17:00:00.000Z')
  assert.equal(ev.imageUrl, 'https://visit.example.com/img/a.jpg')
  assert.equal(ev.ticketUrl, 'https://tickets.example.com/x')
  assert.equal(ev.sourceUrl, 'https://visit.example.com/event/lights/123/')
  assert.equal(ev.description, 'Lights on.')
})

test('eventFromPage falls back to the source city and the page url, and rejects non-events', () => {
  const ev = eventFromPage(page({ '@type': 'Event', name: 'X', startDate: '2026-11-20' }), 'https://a.com/event/x', 'Hull')!
  assert.equal(ev.city, 'Hull'); assert.equal(ev.venueName, 'Hull'); assert.equal(ev.ticketUrl, 'https://a.com/event/x')
  assert.equal(eventFromPage('<html></html>', 'https://a.com/x', 'Hull'), null)
})

test('cancelled and postponed markers map to statuses', () => {
  assert.equal(mapSchemaStatus('https://schema.org/EventCancelled'), 'cancelled')
  assert.equal(mapSchemaStatus('EventPostponed'), 'postponed')
  assert.equal(mapSchemaStatus(undefined), 'upcoming')
})

test('sitemap parsing handles indexes, lastmod and entities', () => {
  const idx = parseSitemap('<sitemapindex><sitemap><loc>https://a.com/event-sitemap.xml</loc><lastmod>2026-10-01</lastmod></sitemap></sitemapindex>')
  assert.equal(idx.isIndex, true); assert.equal(idx.entries[0].url, 'https://a.com/event-sitemap.xml')
  const flat = parseSitemap('<urlset><url><loc>https://a.com/e?a=1&amp;b=2</loc></url><url><loc>https://a.com/f</loc><lastmod>2026-10-20T01:00:00Z</lastmod></url></urlset>')
  assert.equal(flat.isIndex, false); assert.equal(flat.entries[0].url, 'https://a.com/e?a=1&b=2'); assert.equal(flat.entries[1].lastmod, '2026-10-20T01:00:00Z')
})

test('detail patterns match the path only', () => {
  assert.equal(matchesDetailPattern('https://a.com/event/some-show/123/', '^/event/[^/]+/\\d+/?$'), true)
  assert.equal(matchesDetailPattern('https://a.com/whats-on/event/x/1/', '^/event/[^/]+/\\d+/?$'), false)
  assert.equal(matchesDetailPattern('https://a.com/events/category/music', '^/events/(?!category)[^/]+$'), false)
  assert.equal(matchesDetailPattern('https://a.com/events/some-show', '^/events/(?!category)[^/]+$'), true)
})

test('fetch order: due re-checks first, then never-seen (newest lastmod first); past/gone are left alone', () => {
  const now = Date.parse('2026-10-21T12:00:00Z')
  const day = 86_400_000
  const ledger = new Map<string, LedgerRow>([
    ['https://a.com/old-event', { state: 'event', checked_at: new Date(now - 5 * day).toISOString(), start_date: '2026-11-30T00:00:00Z' }],
    ['https://a.com/fresh-event', { state: 'event', checked_at: new Date(now - 1 * day).toISOString(), start_date: '2026-11-30T00:00:00Z' }],
    ['https://a.com/finished', { state: 'event', checked_at: new Date(now - 9 * day).toISOString(), start_date: '2026-10-01T00:00:00Z' }],
    ['https://a.com/past', { state: 'past', checked_at: new Date(now - 40 * day).toISOString(), start_date: '2026-09-01T00:00:00Z' }],
    ['https://a.com/gone', { state: 'gone', checked_at: new Date(now - 10 * day).toISOString(), start_date: null }],
    ['https://a.com/article', { state: 'noevent', checked_at: new Date(now - 30 * day).toISOString(), start_date: null }],
  ])
  const found = ['old-event', 'fresh-event', 'finished', 'past', 'gone', 'article', 'new-a', 'new-b'].map(s => ({ url: `https://a.com/${s}`, lastmod: s === 'new-b' ? '2026-10-20' : s === 'new-a' ? '2026-10-01' : null }))
  assert.deepEqual(chooseUrlsToFetch(found, ledger, now, 10), ['https://a.com/article', 'https://a.com/old-event', 'https://a.com/new-b', 'https://a.com/new-a'])
  assert.deepEqual(chooseUrlsToFetch(found, ledger, now, 1), ['https://a.com/new-b'])
})


test('address strings and map-place objects give a venue, town and postcode', () => {
  assert.deepEqual(parseAddressString('60 Low Petergate, York, YO1 7HZ, United Kingdom'), { address: '60 Low Petergate', city: 'York', postcode: 'YO1 7HZ' })
  assert.deepEqual(parseAddressString('Portlethen, AB12 4PT'), { address: null, city: 'Portlethen', postcode: 'AB12 4PT' })
  const l = parseLocation({ name: { name: 'Epic Studios', street_number: '112-114', street_name: 'Magdalen Street', city: 'Norwich', post_code: 'NR3 1JD', lat: 52.63, lng: 1.29 }, address: { streetAddress: '112-114 Magdalen Street' } })
  assert.deepEqual([l.venueName, l.address, l.city, l.postcode, l.lat], ['Epic Studios', '112-114 Magdalen Street', 'Norwich', 'NR3 1JD', 52.63])
  assert.equal(parseLocation({ '@type': 'LocalBusiness', name: 'Birmingham Hippodrome', geo: { latitude: 52.47, longitude: -1.89 } }).city, null)
})

test('offsets written without a colon are understood', () => {
  assert.equal(startDateToIso('2027-09-23T19:00:00+0100'), '2027-09-23T18:00:00.000Z')
  assert.equal(startDateToIso('2026-11-19 20:00:00'), '2026-11-19T20:00:00.000Z')
})

test('never-seen pages: same lastmod day falls back to highest id first', () => {
  assert.equal(pageId('https://a.com/event/some-show/176524101/'), 176524101)
  assert.equal(pageId('https://a.com/events/3163019-fajitas-with-fair'), 3163019)
  assert.equal(pageId('https://a.com/event/some-show/'), 0)
  assert.equal(pageId('https://a.com/whats-on/2026-iihf-cup-final-p1036981'), 1036981)
  assert.equal(pageId('https://a.com/events/art-show-29102026-3162662/'), 3162662)
  const found = [
    { url: 'https://a.com/event/old/100000101/', lastmod: '2026-10-20T01:00:00Z' },
    { url: 'https://a.com/event/new/900000101/', lastmod: '2026-10-20T03:00:00Z' },
    { url: 'https://a.com/event/mid/500000101/', lastmod: '2026-10-20T02:00:00Z' },
  ]
  assert.deepEqual(chooseUrlsToFetch(found, new Map(), Date.now(), 2), ['https://a.com/event/new/900000101/', 'https://a.com/event/mid/500000101/'])
})

test('a large backlog still leaves room for refreshes', () => {
  const now = Date.parse('2026-10-21T12:00:00Z')
  const ledger = new Map<string, LedgerRow>([['https://a.com/event/known/100/', { state: 'event', checked_at: new Date(now - 9 * 86_400_000).toISOString(), start_date: '2026-12-01T00:00:00Z' }]])
  const found = [{ url: 'https://a.com/event/known/100/', lastmod: null }, ...Array.from({ length: 50 }, (_, i) => ({ url: `https://a.com/event/new-${i}/${1000 + i}/`, lastmod: null }))]
  const chosen = chooseUrlsToFetch(found, ledger, now, 10)
  assert.equal(chosen.length, 10)
  assert.ok(chosen.includes('https://a.com/event/known/100/'))
})

test('robots.txt: our group or *, longest match wins, crawl-delay', () => {
  const txt = `User-agent: *\nDisallow: /plugins/crm/count/\nAllow: /\nCrawl-delay: 2\n\nUser-agent: GPTBot\nDisallow: /`
  const r = parseRobots(txt)
  assert.equal(r.crawlDelaySec, 2)
  assert.ok(robotsAllows(r, '/event/foo/123/'))
  assert.ok(!robotsAllows(r, '/plugins/crm/count/x'))
  const own = parseRobots(`User-agent: *\nDisallow: /\n\nUser-agent: TheShowFinderBot\nAllow: /events/\nDisallow: /`)
  assert.ok(robotsAllows(own, '/events/x'))
  assert.ok(!robotsAllows(own, '/other'))
  const wild = parseRobots(`User-agent: *\nDisallow: /*?print=\nDisallow: /search$`)
  assert.ok(!robotsAllows(wild, '/event/a?print=1'))
  assert.ok(robotsAllows(wild, '/search/results'))
  assert.ok(!robotsAllows(wild, '/search'))
  assert.deepEqual(parseRobots(''), { allow: [], disallow: [], crawlDelaySec: null })
})

describe('Simpleview event data (Visit Manchester, Visit Bristol...)', async () => {
  const { simpleviewDetails, withSimpleviewDetails } = await import('./localEventParsing.ts')
  const page = (data: object) => `<html><script>require([], function(){ var data = ${JSON.stringify(data)}; detail.init(data) })</script></html>`
  const mk = page({
    recid: '116871101', location: 'TRAFFORD', title: 'Mk', latitude: 53.46428, longitude: -2.285,
    linkUrl: 'https://www.datathistle.com/details/abc/www.seetickets.com/',
    openings: [{ startdate: '2027-03-12T00:00:00.000Z', enddate: '2027-03-12T00:00:00.000Z', days: [{ day: 5, open: true, times: [{ timeopen: '0001-01-01T21:00:00.000Z' }] }] }],
    udfs: [{ name: 'Address1', value_string: 'O2 Victoria Warehouse' }, { name: 'Address2', value_string: 'Trafford Wharf Road' }, { name: 'City', value_string: 'Manchester' }, { name: 'Zip', value_string: 'M17 1AB' }, { name: 'Description', value_string: 'He said "}; not the end"' }],
  })
  test('reads the time, venue, postcode and booking link', () => {
    const d = simpleviewDetails(mk, '2027-03-12')!
    assert.equal(d.time, '21:00')
    assert.equal(d.venueName, 'O2 Victoria Warehouse')
    assert.equal(d.postcode, 'M17 1AB')
    assert.equal(d.bookingUrl, 'https://www.datathistle.com/details/abc/www.seetickets.com/')
  })
  test('a listing with no time and only an area gets the real time and venue', () => {
    const ev = { title: 'Mk', description: null, imageUrl: null, startDate: '2027-03-12T00:00:00.000Z', status: 'upcoming' as const, sourceUrl: 'https://www.visitmanchester.com/event/mk/116871101/', venueName: 'TRAFFORD', address: null, city: 'Manchester', postcode: null, lat: null, lng: null, ticketUrl: 'https://www.visitmanchester.com/event/mk/116871101/' }
    const out = withSimpleviewDetails(ev, mk)
    assert.equal(out.startDate, '2027-03-12T21:00:00.000Z')   // 21:00 UK in March (GMT)
    assert.equal(out.venueName, 'O2 Victoria Warehouse')
    assert.equal(out.postcode, 'M17 1AB')
    assert.equal(out.ticketUrl, 'https://www.datathistle.com/details/abc/www.seetickets.com/')
  })
  test('a page without the data block is left as it is', () => {
    assert.equal(simpleviewDetails('<html></html>', '2027-03-12'), null)
  })
})

// ── Multi-performance pages (24 Dec 2026, Derby: Snow White at Derby Arena listed 47 performances, we kept one) ──

const perf = (i: string, start: string, name = 'Snow White') => ({
  '@context': 'http://www.schema.org', '@type': 'Event', name, startDate: start, endDate: start.replace(/T\d\d/, 'T23'),
  url: `https://www.derbylive.co.uk/derby-live/whats-on/snow-white/?i=${i}`,
  location: { '@type': 'Place', name: 'Derby Arena', address: { '@type': 'PostalAddress', streetAddress: 'Royal Way, Pride Park', addressLocality: 'Derby', postalCode: 'DE24 8JB' } },
  offers: [{ url: `https://www.derbylive.co.uk/derby-live/whats-on/snow-white/?i=${i}` }],
})
const ld = (...objs: object[]) => objs.map(o => `<script type="application/ld+json">${JSON.stringify(o)}</script>`).join('\n')
const DERBY_PAGE = 'https://www.derbylive.co.uk/whats-on/snow-white/'

test('a page listing several performances gives one event per performance, each with its own start and key', () => {
  const html = ld(perf('734097', '2026-12-04T10:00:00+0000'), perf('736500', '2026-12-24T11:00:00+0000'), perf('737498', '2026-12-24T15:30:00+0000'), perf('737500', '2026-12-31T15:30:00+0000'),
    { '@type': 'Event', name: 'Peter Pan', startDate: '2027-02-01T19:00:00+0000', url: 'https://www.derbylive.co.uk/derby-live/whats-on/peter-pan/?i=1' })
  const evs = eventsFromPage(html, DERBY_PAGE, 'Derby')
  assert.equal(evs.length, 4, 'the unrelated "Peter Pan" event on the page is not a performance of this show')
  assert.deepEqual(evs.map(e => e.startDate), ['2026-12-04T10:00:00.000Z', '2026-12-24T11:00:00.000Z', '2026-12-24T15:30:00.000Z', '2026-12-31T15:30:00.000Z'])
  assert.equal(evs[0].sourceUrl, DERBY_PAGE, 'first performance keeps the page address (rows already on the site keep updating)')
  assert.equal(evs[1].sourceUrl, 'https://www.derbylive.co.uk/derby-live/whats-on/snow-white/?i=736500')
  assert.equal(new Set(evs.map(e => e.sourceUrl)).size, 4, 'two performances on the same day are separate rows')
  assert.ok(evs.every(e => e.endDate === null), 'performances never get an end date')
  assert.equal(lastStart(evs), '2026-12-31T15:30:00.000Z')
})

test('performances without their own address are keyed by page + start time; duplicates of one start are dropped', () => {
  const p = (start: string) => ({ '@type': 'TheaterEvent', name: 'The Railway Children', startDate: start })
  const evs = eventsFromPage(ld(p('2026-12-29T14:30:00'), p('2026-12-29T19:15:00'), p('2026-12-29T19:15:00')), 'https://t.example/show/rc/', 'Derby')
  assert.deepEqual(evs.map(e => e.sourceUrl), ['https://t.example/show/rc/', 'https://t.example/show/rc/#2026-12-29T19:15'])
})

test('a date range alone never becomes invented sessions; a continuous event keeps its real end date', () => {
  const evs = eventsFromPage(ld({ '@type': 'ExhibitionEvent', name: 'Winter Lights', startDate: '2026-12-01', endDate: '2027-01-05' }), 'https://a.example/e/lights', 'Derby')
  assert.equal(evs.length, 1)
  assert.equal(evs[0].endDate, startDateToIso('2027-01-05'))
  const sameDay = eventsFromPage(ld({ '@type': 'Event', name: 'Gig', startDate: '2026-12-01T19:30:00', endDate: '2026-12-01T23:00:00' }), 'https://a.example/e/gig', 'Derby')
  assert.equal(sameDay[0].endDate, null, 'an end time on the same evening is not a run')
})

test('a show whose first performance has passed is still re-checked until its last one (and once more for old ledger rows)', () => {
  const now = Date.parse('2026-12-20T12:00:00Z'), day = 86_400_000
  const ledger = new Map<string, LedgerRow>([
    // new rule: the ledger holds the LAST performance (31 Dec) -> still due
    ['https://a.com/snow-white', { state: 'event', checked_at: new Date(now - 4 * day).toISOString(), start_date: '2026-12-31T15:30:00Z' }],
    // written before the fix: first performance (4 Dec), last read 29 Nov -> gets one more look
    ['https://a.com/old-run', { state: 'event', checked_at: '2026-11-29T09:00:00Z', start_date: '2026-12-04T10:00:00Z' }],
    // a single show that happened, read after it started -> left alone
    ['https://a.com/done', { state: 'event', checked_at: '2026-12-10T09:00:00Z', start_date: '2026-12-04T10:00:00Z' }],
  ])
  const found = ['snow-white', 'old-run', 'done'].map(s => ({ url: `https://a.com/${s}`, lastmod: null }))
  assert.deepEqual(chooseUrlsToFetch(found, ledger, now, 10).sort(), ['https://a.com/old-run', 'https://a.com/snow-white'])
})

test('re-checking a stored performance matches that performance, never the page\'s first one', () => {
  const perfs = [
    { sourceUrl: DERBY_PAGE, startDate: '2026-12-04T10:00:00.000Z' },
    { sourceUrl: 'https://www.derbylive.co.uk/derby-live/whats-on/snow-white/?i=736500', startDate: '2026-12-24T11:00:00.000Z' },
    { sourceUrl: 'https://www.derbylive.co.uk/derby-live/whats-on/snow-white/?i=737498', startDate: '2026-12-24T15:30:00.000Z' },
  ]
  assert.equal(pickPerformance(perfs, { source_url: 'https://www.derbylive.co.uk/derby-live/whats-on/snow-white/?i=737498' })?.startDate, '2026-12-24T15:30:00.000Z')
  assert.equal(pickPerformance(perfs, { source_url: 'https://other/', start_date: '2026-12-24T11:00:00Z' })?.startDate, '2026-12-24T11:00:00.000Z')
  assert.equal(pickPerformance(perfs, { source_url: 'https://other/', start_date: '2026-12-24T13:00:00Z' }), undefined, 'two performances that day: not guessed')
  assert.equal(pickPerformance(perfs, { source_url: 'https://other/', start_date: '2026-12-04T19:00:00Z' })?.startDate, '2026-12-04T10:00:00.000Z', 'the only one that day')
})

test('the page\'s own event type files a local import under family / theatre / comedy / music, else local', () => {
  assert.equal(categoryFromSchema('Event', ['ChildrensEvent', 'TheaterEvent']), 'family')
  assert.equal(categoryFromSchema('TheaterEvent', undefined), 'theatre')
  assert.equal(categoryFromSchema('https://schema.org/ComedyEvent', undefined), 'comedy')
  assert.equal(categoryFromSchema('MusicEvent', undefined), 'concert')
  assert.equal(categoryFromSchema('Event', undefined), undefined)
  const sw = eventsFromPage(ld({ '@type': 'Event', additionalType: ['ChildrensEvent', 'TheaterEvent'], name: 'Snow White', startDate: '2026-12-27T11:00:00+0000' }), 'https://www.derbylive.co.uk/whats-on/snow-white/', 'Derby')
  assert.equal(sw[0].category, 'family')
})

test('eveningIfAmTypo: a gig at 7:30am is 7:30pm; daytime events and local listings are left alone', () => {
  const base = { title: 'Funk Connection - Krakatoa', venueName: 'Krakatoa', startDate: '2027-03-27T07:30:00.000Z', category: 'concert' as const }
  assert.equal(eveningIfAmTypo(base).startDate, '2027-03-27T19:30:00.000Z')
  assert.equal(eveningIfAmTypo({ ...base, title: 'Breakfast Jazz' }).startDate, base.startDate)
  assert.equal(eveningIfAmTypo({ ...base, category: undefined }).startDate, base.startDate)
  assert.equal(eveningIfAmTypo({ ...base, startDate: '2027-03-27T19:30:00.000Z' }).startDate, '2027-03-27T19:30:00.000Z')
  assert.equal(eveningIfAmTypo({ ...base, startDate: '2027-07-10T06:30:00.000Z' }).startDate, '2027-07-10T18:30:00.000Z')
})

test('fetch order: a listing whose date passed but was not re-read since beats an older ordinary re-check', () => {
  const now = Date.parse('2026-12-26T12:00:00Z')
  const day = 86_400_000
  const ledger = new Map<string, LedgerRow>([
    ['https://a.com/article', { state: 'noevent', checked_at: new Date(now - 60 * day).toISOString(), start_date: null }],
    ['https://a.com/jack', { state: 'event', checked_at: '2026-11-02T13:16:52Z', start_date: '2026-11-28T00:00:00Z' }],
    ['https://a.com/recent-run', { state: 'event', checked_at: new Date(now - 1 * day).toISOString(), start_date: '2026-11-28T00:00:00Z' }],
  ])
  const found = ['article', 'jack', 'recent-run', 'new'].map(s => ({ url: `https://a.com/${s}`, lastmod: null }))
  assert.deepEqual(chooseUrlsToFetch(found, ledger, now, 10).slice(0, 2), ['https://a.com/jack', 'https://a.com/article'])
})

test('eveningIfAmTypo: local music nights at 8am move to 8pm; daytime sessions stay', () => {
  const blue = { title: 'Blue Room Sessions: Ken Haddock & John McCullough', venueName: 'The Harrison Chambers of Distinction', startDate: '2026-12-30T08:00:00.000Z', category: undefined }
  assert.equal(eveningIfAmTypo(blue).startDate, '2026-12-30T20:00:00.000Z')
  assert.equal(eveningIfAmTypo({ ...blue, title: 'Toddler Music Session' }).startDate, blue.startDate)
  assert.equal(eveningIfAmTypo({ ...blue, title: 'Farmers Market' }).startDate, blue.startDate)
})
