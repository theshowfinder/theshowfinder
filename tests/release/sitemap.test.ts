// The real sitemap against the invented site, with failed, short and very long lists.
import test, { before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { startFixtureDb } from './support/fixture-db.mjs'
import * as site from './support/site-fixtures.mjs'
import { event, uuid } from './support/rows.mjs'

/* eslint-disable @typescript-eslint/no-explicit-any */
const E = site.EVENTS as any
let fx: any, sitemap: () => Promise<Array<{ url: string }>>
const info = console.info
before(async () => {
  fx = await startFixtureDb({ ...site, tables: {} } as any)
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: fx.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture', SUPABASE_SERVICE_ROLE_KEY: 'fixture' })
  sitemap = (await import('@/lib/sitemapEntries')).default as any
  console.info = () => {}
})
after(async () => { console.info = info; await fx.close() })
beforeEach(() => { fx.db.fail.clear(); fx.db.unsupported.length = 0; fx.db.tables = structuredClone(site.tables) })
const paths = async () => { const p = (await sitemap()).map(x => x.url.replace('https://www.theshowfinder.com', '')); assert.deepEqual(fx.db.unsupported, []); return p }
const T = (name: string) => fx.db.tables[name] as any[]

test('each kind of event is in or out for its own reason', async () => {
  const p = await paths()
  const inside = ['compared', 'matinee', 'evening', 'own', 'tourDate', 'stubhubPriced', 'copyKept', 'notOnSale', 'westEnd0', 'soldOut0', 'doorsInText', 'relisted', 'ringA']
  const outside = { duplicate: 'grouped copy', merged: 'redirects', chainOld: 'redirects', copyMain: 'redirects', hiddenTwin: 'redirects', hiddenAlone: '404', cancelled: 'cancelled', vanished: 'cancelled', postponed: 'postponed', past: 'over', parking: 'add-on, 404', runA: 'one seller, nothing added: noindex', outdoorsInText: 'the text gives no doors time: noindex', ringB: 'redirects to its twin', relistedOld: 'cancelled', offCopy: 'council listing' }
  for (const k of inside) assert.ok(p.includes(`/events/${E[k].slug}`), `${k} is missing`)
  for (const [k, why] of Object.entries(outside)) assert.ok(!p.includes(`/events/${E[k].slug}`), `${k} is listed (${why})`)
  assert.equal(new Set(p).size, p.length)
})

test('merged artists and venues are left out; an artist page with nothing on is not listed for old bookings', async () => {
  const [player] = T('artists')
  T('artists').push({ ...player, id: uuid(301), slug: 'merged-away', merged_into: player.id, is_featured: true }, { ...player, id: uuid(302), slug: 'packages-only' })
  T('venues').push({ ...T('venues')[0], id: uuid(303), slug: 'old-hall', details: { duplicate_of: uuid(1) } })
  for (const [i, k] of ['duplicate', 'parking'].entries()) T('event_artists').push({ event_id: E[k].id, artist_id: uuid(302), is_headliner: true, order: i })
  for (const i of [0, 1, 2]) T('events').push(event({ id: uuid(310 + i), slug: `at-old-hall-${i}`, venue_id: uuid(303), tickets_url: 'https://a', see_tickets_affiliate_url: 'https://b' }))
  const p = await paths()
  for (const x of ['/artists/merged-away', '/artists/packages-only', '/venues/old-hall', '/artists/the-resting-band', '/venues/quiet-hall-derby']) assert.ok(!p.includes(x), x)
  assert.ok(p.includes('/artists/the-fixture-players') && p.includes('/venues/fixture-hall-derby'))
})

test('a copy merged into a show that began in the last few hours still redirects there, so it is not listed', async () => {
  const began = event({ id: uuid(330), slug: 'began', title: 'Began', venue_id: uuid(1), start_date: new Date(Date.now() - 3_600_000).toISOString() })
  T('events').push(began, event({ id: uuid(331), slug: 'began-copy', title: 'Began', venue_id: uuid(1), merged_into: began.id, start_date: new Date(Date.now() + 3_600_000).toISOString(), tickets_url: 'https://a', see_tickets_affiliate_url: 'https://b' }))
  assert.ok(!(await paths()).includes('/events/began-copy'))
})

// Every list the sitemap is built from. Before 29 Dec 2026 five of these failed quietly: duplicates and hidden pages
// went in, or West End, organiser and artist pages dropped out, and the result was served for a day.
for (const table of ['events', 'venues', 'artists', 'event_canonical_map', 'listing_hides', 'news_stories', 'tour_dates', 'organisers', 'listed_events_with_venue', 'events:head', 'venues:head', 'artists:head', 'event_canonical_map:schema', 'listing_hides:range'])
  test(`${table} fails: no sitemap at all, so the last good one stays`, async () => {
    fx.db.fail.add(table)
    await assert.rejects(sitemap(), (e: Error) => e.name === 'DbUnavailableError' || /failed|unavailable|timeout/i.test(e.message))
    fx.db.fail.clear()
    assert.ok((await paths()).includes(`/events/${E.compared.slug}`))
  })

test('West End list: with nothing held, a failure is an error, never an empty list (which made every show a 404)', async () => {
  const { getWestEndShows } = await import('@/lib/showPool')
  fx.db.fail.add('*')
  const quiet = console.error; console.error = () => {}
  try { await assert.rejects(getWestEndShows(), { name: 'DbUnavailableError' }) } finally { console.error = quiet }
})

test('rows missing without an error are noticed: read against the database\'s own count', async () => {
  for (let i = 0; i < 60; i++) {
    T('events').push(event({ id: uuid(400 + i), slug: `extra-${i}`, title: `Extra ${i}`, venue_id: uuid(1) }))
    T('venues').push({ ...T('venues')[0], id: uuid(500 + i), slug: `extra-hall-${i}` })
    T('artists').push({ ...T('artists')[0], id: uuid(600 + i), slug: `extra-act-${i}` })
  }
  await paths()
  for (const table of ['events', 'venues', 'artists']) { fx.db.fail = new Set([`${table}:short`]); await assert.rejects(sitemap(), new RegExp(`sitemap ${table}: read \\d+ of \\d+ rows`)) }
})

test('lists longer than one request (1,000 rows) are read to the end', async () => {
  const [story] = T('news_stories')
  for (let i = 0; i < 1100; i++) {
    T('news_stories').push({ ...story, id: uuid(2000 + i), slug: `story-${i}`, published_at: new Date(Date.now() - 86_400_000 - i * 60_000).toISOString() })
    T('listing_hides').push({ event_id: uuid(5000 + i), reason: null })
  }
  T('events').push(event({ id: uuid(6099), slug: 'last-hidden', venue_id: uuid(1), tickets_url: 'https://a', see_tickets_affiliate_url: 'https://b' }))
  const p = await paths()
  assert.equal(p.filter(x => x.startsWith('/news/story-')).length, 1100)
  assert.ok(!p.includes('/events/last-hidden'))
})

test('a month page with too few shows left tomorrow is not listed today', async () => {
  const { MIN_INDEXABLE } = await import('@/lib/cityTypeSeo'); const { upcomingMonths } = await import('@/lib/cityMonthSeo')
  const slug = `/cities/Hull/${upcomingMonths()[0].slug}`
  const hull = (i: number, ms: number) => event({ id: uuid(700 + i), slug: `hull-${i}`, title: `Hull ${i}`, venue_id: uuid(5), start_date: new Date(Date.now() + ms).toISOString() })
  T('events').push(...Array.from({ length: MIN_INDEXABLE }, (_, i) => hull(i, 60_000 * (i + 1))))
  assert.ok(!(await paths()).includes(slug))
})
