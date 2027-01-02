// Stage 3D: the nightly merge and the facts check, run as the jobs run them, against an in-memory database.
import test, { before, beforeEach, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { startFixtureDb } from './support/fixture-db.mjs'
import { event, venue, ukTime, ukDay } from './support/rows.mjs'
import { views } from './support/site-fixtures.mjs'

/* eslint-disable @typescript-eslint/no-explicit-any */
let workAsyncStorage: any, fx: any, merge: any, mergeRoute: any, facts: any
const realFetch = globalThis.fetch, outside = new Map<string, unknown>()
const hall = venue({ name: 'Derby Theatre', slug: 'derby-theatre-derby' }), baltic = venue({ name: 'Jacaranda Baltic', slug: 'jacaranda-baltic-liverpool', city: 'Liverpool', postcode: 'L1 0AH', lat: 53.395, lng: -2.981 }), arena = venue({ name: 'Derby Arena', slug: 'derby-arena-derby', postcode: 'DE24 8JB', lat: 52.914, lng: -1.447 })
const T = () => fx.db.tables, LIVE = ['upcoming', 'on_sale', 'sold_out'], row = (slug: string) => T().events.find((e: any) => e.slug === slug)
const live = () => T().events.filter((e: any) => LIVE.includes(e.status) && !e.merged_into).map((e: any) => e.slug).sort()
const noGaps = () => assert.deepEqual(fx.db.unsupported, [], 'the fixture database did not understand a query')
const run = async (o = {}) => { const r = await merge.mergeDuplicatePages(o); noGaps(); return r }
const KEY = { request: (path: string) => new Request(`https://x.example${path}`, { headers: { authorization: 'Bearer fixture' } }) }
/** Inside what Next gives a route, so that asking for fresh pages works. */
const asRoute = (f: () => Promise<Response>): Promise<Response> => workAsyncStorage.run({ incrementalCache: {}, route: '/api/cron/x', pendingRevalidatedTags: [] } as any, f)
const check = async (steps: string) => { const r = await (await asRoute(() => facts.GET(KEY.request(`/api/cron/facts-check?steps=${steps}`)))).json(); noGaps(); assert.equal(r.success, true, JSON.stringify(r)); return r }
/** All that a run may change, without the clock. */
const look = () => JSON.stringify(Object.fromEntries(Object.entries(T()).filter(([k]) => k !== 'job_runs').map(([k, rows]: any) => [k, rows.map((r: any) => JSON.stringify({ ...r, id: ['event_merge_reviews', 'event_artists'].includes(k) ? 0 : r.id, updated_at: 0, created_at: 0, decided_at: 0 })).sort()])))

const at = ukTime(40, '19:30'), tm = (slug: string, o = {}) => event({ slug, title: 'The Fixture Players', venue_id: hall.id, start_date: at, ticketmaster_id: slug.toUpperCase(), tickets_url: `https://www.ticketmaster.co.uk/event/${slug}`, ...o })
const st = (slug: string, o = {}) => event({ slug, title: 'The Fixture Players', venue_id: hall.id, start_date: at, source: 'see_tickets', source_url: `https://www.seetickets.com/tour/${slug}`, see_tickets_affiliate_url: `https://www.awin1.com/cread.php?ued=${slug}`, ...o })
const gb = (slug: string, o = {}) => event({ slug, title: 'The Fixture Players', venue_id: hall.id, start_date: at, source: 'gigsberg', source_url: `https://gigsberg.com/tickets/x/show-${slug}`, gigsberg_affiliate_url: `https://gigsberg.com/tickets/x/show-${slug}?aff=showfinder`, gigsberg_inventory_status: 'available', resale_from: 45, ...o })
const sh = (slug: string, o = {}) => event({ slug, title: 'The Fixture Players', venue_id: hall.id, start_date: at, source: 'stubhub', source_url: `https://www.stubhub.co.uk/x/event/${slug}/`, stubhub_url: `https://www.stubhub.co.uk/x/event/${slug}/?irclickid=keep`, stubhub_from: 60, ...o })
const co = (slug: string, o = {}) => event({ slug, title: 'The Fixture Players', venue_id: hall.id, start_date: at, source: 'derby_council', source_url: `https://visit.example/${slug}`, own_ticket_url: `https://visit.example/${slug}`, ...o })

before(async () => {
  fx = await startFixtureDb({ tables: {}, views, rpc: { refresh_event_canonical: () => 1, site_invariants: () => ({}), facts_time_claims: () => [] } })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: fx.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture', SUPABASE_SERVICE_ROLE_KEY: 'fixture', CRON_SECRET: 'fixture', RESEND_API_KEY: 'fixture' })
  globalThis.fetch = async (input: any, init?: any) => { const u = String(input?.url ?? input); return u.startsWith(fx.url) ? realFetch(input, init) : outside.has(u) ? Response.json(outside.get(u)) : new Response('not found', { status: 404 }) }
  Object.assign(globalThis, { AsyncLocalStorage }); ({ workAsyncStorage } = (await import('next/dist/server/app-render/work-async-storage.external.js') as any))
  merge = await import('@/lib/eventMerge'); mergeRoute = await import('@/app/api/cron/merge-duplicates/route'); facts = await import('@/app/api/cron/facts-check/route')
})
after(async () => { globalThis.fetch = realFetch; await fx.close() })
beforeEach(() => {
  process.env.EVENT_MERGE = 'live'; outside.clear()
  fx.db.fail.clear(); fx.db.writes.length = 0; fx.db.unsupported.length = 0; fx.db.rpcCalls.length = 0
  fx.db.tables = { venues: [hall, baltic, arena].map(v => ({ ...v })), events: [], event_artists: [], listing_hides: [], event_canonical_map: [], event_merge_reviews: [], see_tickets_catalogue_events: [], stubhub_catalogue_events: [], gigsberg_catalogue_events: [], ttd_catalogue: [], gigsberg_event_links: [], user_favorites: [], event_reminders: [], news_stories: [], listing_quality_issues: [], ticket_types: [], ticket_orders: [], tickets: [], discount_codes: [], job_runs: [] }
})

/** One show on five pages, with everything that hangs on them, and one real question. */
const scene = () => {
  T().events = [tm('tm'), st('st'), gb('gb'), sh('sh'), co('co'), tm('ask', { title: 'Another Act', venue_id: arena.id }), co('ask-co', { title: 'Another Act', venue_id: arena.id, start_date: ukTime(40, '18:30') })]
  T().event_artists = [{ event_id: row('tm').id, artist_id: 'a1', is_headliner: true, order: 0 }, { event_id: row('st').id, artist_id: 'a1', is_headliner: true, order: 0 }, { event_id: row('st').id, artist_id: 'a2', is_headliner: false, order: 1 }]
  T().user_favorites = [{ id: 1, user_id: 'u1', event_id: row('gb').id }, { id: 2, user_id: 'u2', event_id: row('gb').id }, { id: 3, user_id: 'u2', event_id: row('tm').id }]
  T().event_reminders = [{ id: 1, event_id: row('sh').id, sent_at: null }, { id: 2, event_id: row('sh').id, sent_at: at }]
  T().news_stories = [{ id: 1, event_ids: [row('st').id, row('ask').id] }]
  T().see_tickets_catalogue_events = [{ id: 'c1', matched_event_id: row('st').id, gone_at: at }]; T().gigsberg_event_links = [{ id: 1, event_id: row('gb').id, gigsberg_event_id: '5' }]
}

describe('one show on five pages', () => {
  test('one page is left, with every seller\'s button, its price, its acts, saves, reminders and news; every old address leads to it', async () => {
    scene(); const r = await run(), k = row('tm')
    assert.deepEqual([r.reportOnly, r.outcome, r.merged, r.questions, r.questionsAsked], [false, 'ok', 4, 1, 1]); assert.deepEqual(live(), ['ask', 'ask-co', 'tm'])
    assert.ok(['st', 'gb', 'sh', 'co'].every(s => row(s).merged_into === k.id))
    assert.deepEqual([k.tickets_url, k.see_tickets_affiliate_url, k.gigsberg_affiliate_url, k.stubhub_url, k.resale_from, k.stubhub_from], [tm('tm').tickets_url, st('st').see_tickets_affiliate_url, gb('gb').gigsberg_affiliate_url, sh('sh').stubhub_url, 45, 60])
    assert.deepEqual(k.info_links, [{ source: 'derby_council', url: 'https://visit.example/co', from_event_id: row('co').id }])
    assert.deepEqual([k.start_date, k.title, k.slug, k.status], [at, 'The Fixture Players', 'tm', 'upcoming'], 'the page itself is untouched')
    assert.deepEqual(T().event_artists.filter((a: any) => a.event_id === k.id).map((a: any) => a.artist_id).sort(), ['a1', 'a2'])
    assert.deepEqual(T().user_favorites.filter((f: any) => f.event_id === k.id).map((f: any) => f.user_id).sort(), ['u1', 'u2'])
    assert.deepEqual(T().event_reminders.map((x: any) => x.event_id === k.id), [true, false]); assert.deepEqual(T().news_stories[0].event_ids, [k.id, row('ask').id])
    assert.deepEqual([T().see_tickets_catalogue_events[0].matched_event_id, T().gigsberg_event_links[0].event_id], [k.id, k.id])
  })
  test('a second run writes nothing', async () => {
    scene(); await run(); const before = look(); fx.db.writes.length = 0
    const r = await run(); assert.equal(fx.db.writes.length, 0); assert.deepEqual([r.merged, r.questionsAsked], [0, 0]); assert.equal(look(), before)
  })
  test('report-only: the same decisions, nothing written', async () => {
    for (const value of [undefined, '', 'true', 'LIVE']) {
      scene(); if (value === undefined) delete process.env.EVENT_MERGE; else process.env.EVENT_MERGE = value
      const r = await run(); assert.equal(fx.db.writes.length, 0); assert.deepEqual([r.reportOnly, r.folds['same performance'], r.questions, r.merged, r.lines.length], [true, 4, 1, 0, 5])
      assert.equal(fx.db.rpcCalls.filter((c: any) => c.name === 'refresh_event_canonical').length, 0)
    }
    process.env.EVENT_MERGE = 'live'; assert.equal((await run({ dryRun: true })).reportOnly, true)
  })
  for (const [table, most] of [['events', 8], ['event_artists', 1], ['user_favorites', 1], ['event_reminders', 4], ['news_stories', 1], ['see_tickets_catalogue_events', 1], ['gigsberg_event_links', 1], ['event_merge_reviews', 1]] as const)
    test(`cut short while writing ${table}: nothing is lost, it says so, and the next run ends where an unbroken one does`, async () => {
      scene(); const ids = new Map(T().events.map((e: any) => [e.slug, e.id])), start = JSON.stringify(T()); await run(); const whole = look()
      for (let n = 0; n < most; n++) {
        fx.db.tables = JSON.parse(start); fx.db.fail.add(`${table}:write=${n}`)
        const r = await run(); assert.equal(r.outcome, 'partial', `${table} after ${n}`); assert.ok(r.problems.length)
        // No page may have gone while a button it held is nowhere.
        for (const e of T().events.filter((x: any) => x.merged_into)) for (const c of ['see_tickets_affiliate_url', 'gigsberg_affiliate_url', 'stubhub_url']) if (e[c]) assert.equal(row('tm')[c], e[c], `${c} after ${n}`)
        fx.db.fail.clear(); assert.equal((await run()).outcome, 'ok'); assert.deepEqual(JSON.parse(look()), JSON.parse(whole), `${table} after ${n}`)
        assert.deepEqual(T().events.map((e: any) => [e.slug, e.id]).sort(), [...ids].sort())
      }
    })
  test('out of time: stops, says so, goes on next time', async () => {
    scene(); const r = await run({ deadlineMs: Date.now() - 1 }); assert.deepEqual([r.outcome, r.merged], ['partial', 0]); assert.match(r.problems[0], /time limit: 4 joins left/)
    assert.equal((await run()).merged, 4)
  })
  test('the pages cannot all be read: nothing is written and the job says it failed', async () => {
    for (const t of ['events', 'venues', 'listing_hides', 'event_merge_reviews', 'see_tickets_catalogue_events']) {
      scene(); fx.db.fail.add(t); const res = await asRoute(() => mergeRoute.GET(KEY.request('/api/cron/merge-duplicates'))); fx.db.fail.clear()
      assert.equal(res.status, 500, t); assert.equal((await res.json()).success, false); assert.equal(live().length, 7, t)
    }
  })
  test('far too many joins at once are not believed: none is made', async () => {
    T().events = Array.from({ length: merge.MAX_FOLDS + 1 }, (_, i) => [tm(`t${i}`, { start_date: ukTime(40 + i, '19:30') }), st(`s${i}`, { start_date: ukTime(40 + i, '19:30') })]).flat()
    const r = await run(); assert.deepEqual([r.outcome, r.merged, fx.db.writes.length], ['failed', 0, 0])
  })
  test('partly done is told as partly done', async () => {
    scene(); T().event_merge_reviews = []; fx.db.fail.add('news_stories:write=0'); const body = await (await asRoute(() => mergeRoute.GET(KEY.request('/api/cron/merge-duplicates')))).json()
    assert.deepEqual([body.success, body.partial], [true, true]); assert.match(body.error, /^Partly done: /)
  })
})

describe('what must stay apart', () => {
  test('Brooke Combe: matinee 17:00 and evening 19:45 at Jacaranda Baltic', async () => {
    T().events = [co('mat', { title: 'Brooke Combe', venue_id: baltic.id, source: 'liverpool_council', start_date: ukTime(40, '17:00') }), co('eve', { title: 'Brooke Combe', venue_id: baltic.id, source: 'liverpool_council', start_date: ukTime(40, '19:45') }), st('mat-st', { title: 'Brooke Combe', venue_id: baltic.id, start_date: ukTime(40, '17:00') }), st('eve-st', { title: 'Brooke Combe', venue_id: baltic.id, start_date: ukTime(40, '19:45') })]
    await run(); assert.deepEqual(live(), ['eve-st', 'mat-st']); assert.deepEqual([row('mat').merged_into, row('eve').merged_into], [row('mat-st').id, row('eve-st').id])
    await check('0,1,2,4,6,7,9,12,13'); assert.deepEqual(live(), ['eve-st', 'mat-st'])
  })
  test('the same show in two venues of one town, and a resale copy on the right one', async () => {
    T().events = [tm('theatre'), tm('arena', { venue_id: arena.id }), sh('copy', { venue_id: arena.id })]
    await run(); assert.deepEqual(live(), ['arena', 'theatre']); assert.equal(row('theatre').stubhub_url, null); assert.ok(row('arena').stubhub_url)
  })
  test('a cancelled show is not brought back, and a live resale copy does not take over its address', async () => {
    T().events = [tm('off', { status: 'cancelled' }), sh('copy')]
    const r = await run(); assert.equal(r.merged, 0); assert.deepEqual([row('off').status, row('off').merged_into], ['cancelled', null])
  })
  test('an extra brings no button to the show', async () => {
    T().events = [co('show'), tm('parking', { title: 'The Fixture Players - Official Ticket and Hotel Bundle' })]
    await run(); assert.equal(row('parking').merged_into, row('show').id); assert.equal(row('show').tickets_url, null)
  })
  test('two different links of one seller, Ticketmaster\'s own included: both pages stay as they are and a person is asked', async () => {
    for (const [a, b] of [[tm('tm', { see_tickets_affiliate_url: 'https://www.awin1.com/cread.php?ued=first' }), st('st')], [tm('tm'), tm('tm2')]]) {
      T().events = [a, b]; T().event_merge_reviews = []; const before = JSON.stringify(T().events), r = await run()
      assert.deepEqual([r.merged, r.questionsAsked], [0, 1]); assert.equal(JSON.stringify(T().events), before); assert.match(T().event_merge_reviews[0].reasons[0], /two different .* links/)
    }
  })
  /** Something happens after the plan was made and before the first page is written. */
  const meanwhile = async (what: () => void, go: () => Promise<any>) => {
    const real = globalThis.fetch; let first = true
    globalThis.fetch = async (i: any, n?: any) => { const u = String(i?.url ?? i); if (first && u.includes('/events?') && u.includes('id=in.')) { first = false; what() } return real(i, n) }
    try { return await go() } finally { globalThis.fetch = real }
  }
  const changes: Array<[string, () => void]> = [
    ['cancelled', () => { row('st').status = 'cancelled' }], ['moved to another time', () => { row('st').start_date = ukTime(40, '14:30') }], ['hidden', () => { T().listing_hides.push({ event_id: row('st').id, reason: 'x' }) }],
    ['the kept page hidden', () => { T().listing_hides.push({ event_id: row('tm').id, reason: 'x' }) }],
    ['ruled out by a person', () => { T().event_merge_reviews.push({ id: 9, kind: 'duplicate_group', group_key: 'k', event_ids: [row('tm').id, row('st').id, 'other'], status: 'not_duplicate' }) }],
    ['given another link', () => { row('st').tickets_url = 'https://www.ticketmaster.co.uk/event/other' }], ['given a checkout', () => { T().ticket_types.push({ id: 't', event_id: row('st').id }) }], ['booked with us', () => { T().ticket_orders.push({ id: 'o', event_id: row('tm').id }) }],
  ]
  for (const [what, change] of changes) test(`checked again right before the join: ${what}`, async () => {
    T().events = [tm('tm'), st('st')]; fx.db.writes.length = 0
    const r = await meanwhile(change, run); assert.deepEqual([r.merged, r.skipped, row('st').merged_into, row('tm').see_tickets_affiliate_url], [0, 1, null, null]); assert.equal(fx.db.writes.length, 0)
  })
  const kick = ukTime(40, '15:00'), league = () => {
    outside.set('https://fantasy.premierleague.com/api/bootstrap-static/', { teams: [{ id: 1, name: 'Everton' }, { id: 2, name: 'Fulham' }] }); outside.set('https://fantasy.premierleague.com/api/fixtures/?future=1', [{ id: 9, team_h: 1, team_a: 2, kickoff_time: kick, provisional_start_time: false }])
    T().events = [tm('tm', { title: 'Everton vs Fulham', start_date: kick, category: 'sports' }), st('st', { title: 'Everton v Fulham', start_date: ukTime(41, '15:00'), category: 'sports' })]
  }
  for (const [what, change] of changes) test(`the league's fixtures too: ${what}`, async () => {
    league(); const r = await meanwhile(change, () => check('0')); assert.deepEqual([r.fixturesFolded, r.fixturesToCheck, row('st').merged_into, row('tm').see_tickets_affiliate_url], [0, 1, null, null])
  })
  test('the league\'s fixtures: a page hidden before is not touched, and with the switch off nothing is joined', async () => {
    league(); T().listing_hides = [{ event_id: row('st').id, reason: 'x' }]; assert.equal((await check('0')).fixturesFolded, 0); assert.equal(row('st').merged_into, null)
    league(); T().listing_hides = []; process.env.EVENT_MERGE = ''; const r = await check('0'); assert.deepEqual([r.reportOnly, r.fixturesFolded, row('st').merged_into], [true, 1, null])
  })
})

test('the listings check at 05:30 and the merge at 05:35: a show listed twice stays listed once, with both links', async () => {
  // Before: the check hid one of the two, the merge joined the other into the hidden one, and the show was on no list.
  T().events = [tm('tm', { price_from: 20 }), st('st')]
  const r = await (await import('@/lib/listingCheckRun')).runListingCheck(); noGaps(); assert.equal(r.scanned, 2); assert.equal(T().listing_hides.length, 0)
  await run(); assert.deepEqual(live(), ['tm']); assert.ok(row('tm').see_tickets_affiliate_url); assert.equal((await (await import('@/lib/listingCheckRun')).runListingCheck()).scanned, 1)
})

describe('tickets sold by us or by an organiser', () => {
  const hangs: Array<[string, () => void]> = [
    ['an organiser\'s page', () => { row('own').organiser_id = 'org' }], ['a page an organiser sent in', () => { row('own').source = 'organiser' }],
    ['ticket types', () => { T().ticket_types = [{ id: 't', event_id: row('own').id, price_pence: 1000 }] }], ['a booking', () => { T().ticket_orders = [{ id: 'o', event_id: row('own').id, status: 'confirmed' }] }],
    ['an issued ticket', () => { T().tickets = [{ id: 'k', event_id: row('own').id, code: 'A' }] }], ['a discount code', () => { T().discount_codes = [{ id: 'd', event_id: row('own').id, code: 'X' }] }],
  ]
  for (const [what, hang] of hangs) test(`${what}: no job joins it, and neither page nor booking is touched`, async () => {
    for (const other of [tm('other'), co('other')]) {
      T().events = [co('own', { own_ticket_url: null }), other]; for (const t of ['ticket_types', 'ticket_orders', 'tickets', 'discount_codes']) T()[t] = []; T().event_merge_reviews = []
      hang(); const before = JSON.stringify([T().events, T().ticket_types, T().ticket_orders, T().tickets, T().discount_codes]), r = await run()
      assert.deepEqual([r.merged, live()], [0, ['other', 'own']]); assert.equal(JSON.stringify([T().events, T().ticket_types, T().ticket_orders, T().tickets, T().discount_codes]), before); assert.equal(r.questionsAsked, 1)
    }
  })
  test('a person cannot make such a page lead elsewhere either, but can keep it and join the other', async () => {
    T().events = [tm('tm'), co('own', { organiser_id: 'org' })]
    await assert.rejects(merge.mergeEventsInto(row('tm').id, [row('own').id]), /sells tickets on its own page/); assert.equal(row('own').merged_into, null)
    await merge.mergeEventsInto(row('own').id, [row('tm').id]); assert.equal(row('tm').merged_into, row('own').id); assert.ok(row('own').tickets_url)
  })
  test('if our own orders cannot be read, nothing is joined', async () => {
    scene(); fx.db.fail.add('ticket_orders'); await assert.rejects(merge.mergeDuplicatePages()); fx.db.fail.clear(); assert.equal(live().length, 7)
  })
})

describe('the facts check no longer has rules of its own', () => {
  const ALL = '0,1,2,4,6,7,9,12,13'
  test('it joins nothing, moves no start and unlinks nothing that the merge job or the matchers decide', async () => {
    T().events = [tm('tm'), co('doors', { start_date: ukTime(40, '18:30') }), gb('gb-late', { start_date: ukTime(40, '21:30') }), st('st-moved')]
    T().see_tickets_catalogue_events = [{ id: 'x', matched_event_id: row('st-moved').id, event_date: ukDay(ukTime(41, '19:30')), event_time: '19:30', gone_at: null, url: 'u' }]
    T().listing_quality_issues = [{ id: 1, event_id: row('tm').id, other_event_id: row('doors').id, status: 'open', kind: 'near_duplicate' }]
    const before = JSON.stringify(T().events); await check(ALL); assert.equal(JSON.stringify(T().events), before); assert.equal(T().listing_quality_issues[0].status, 'open')
  })
  test('a settled question is closed', async () => {
    T().events = [tm('tm'), co('co', { merged_into: 'x' })]; T().listing_quality_issues = [{ id: 1, event_id: row('tm').id, other_event_id: row('co').id, status: 'open', kind: 'near_duplicate' }]
    assert.equal((await check('13')).pairsClosed, 1); assert.equal(T().listing_quality_issues[0].status, 'ok')
  })
  test('a cancelled matinee takes its own tourism copy off, not the evening\'s; who said it is recorded; only when switched on', async () => {
    const scene2 = () => { T().events = [tm('mat', { status: 'cancelled', start_date: ukTime(40, '14:30') }), tm('eve'), co('co-mat', { start_date: ukTime(40, '14:30') }), co('co-eve')] }
    scene2(); process.env.EVENT_MERGE = ''; const r = await check('12'); assert.deepEqual([r.reportOnly, r.councilCancelledBySeller, row('co-mat').status], [true, 1, 'upcoming'])
    scene2(); process.env.EVENT_MERGE = 'live'; await check('12'); assert.deepEqual([row('co-mat').status, row('co-eve').status, row('co-mat').details.status_said.by], ['cancelled', 'upcoming', 'ticketmaster'])
    fx.db.writes.length = 0; await check('12'); assert.equal(fx.db.writes.filter((w: any) => w.table !== 'job_runs').length, 0)
  })
  const fest = (from = 41, o: object[] = [{}, {}, {}]) => { T().events = o.map((x, i) => tm(`d${i + 1}`, { title: `Fixture Festival - Day ${i + 1}`, start_date: ukTime(from + i + (from < 0 && i ? 1 : 0), '12:00'), ...x })) }
  const leads = () => T().events.map((e: any) => T().events.find((k: any) => k.id === e.merged_into)?.slug ?? null)
  test('festival days: with the switch off they are only reported, neither joined nor opened again', async () => {
    fest(); process.env.EVENT_MERGE = ''; let before = JSON.stringify(T().events), r = await check('4')
    assert.equal(JSON.stringify(T().events), before); assert.deepEqual([r.reportOnly, r.daysFolded], [true, 2]); assert.match(r.samples[0], /report only/)
    fest(-1); row('d2').merged_into = row('d3').merged_into = row('d1').id; before = JSON.stringify(T().events); r = await check('4')
    assert.equal(JSON.stringify(T().events), before); assert.equal(r.daysReopened, 1)
  })
  test('festival days, switched on: one page, the next day\'s when the first is over; again changes nothing; the merge job leaves them', async () => {
    fest(); await check('4'); assert.deepEqual(leads(), [null, 'd1', 'd1']); await run(); assert.deepEqual(leads(), [null, 'd1', 'd1'])
    fx.db.writes.length = 0; await check('4'); assert.equal(fx.db.writes.filter((w: any) => w.table === 'events').length, 0)
    for (const [d, n] of [['d1', -1], ['d2', 1], ['d3', 2]] as const) row(d).start_date = ukTime(n, '12:00'); await check('4'); assert.deepEqual(leads(), [null, null, 'd2'])
  })
  test('festival days: cut short after any write, the next run finishes', async () => {
    for (let n = 0; n < 3; n++) {
      fest(-1); row('d2').merged_into = row('d3').merged_into = row('d1').id; fx.db.fail.add(`events:write=${n}`)
      await asRoute(() => facts.GET(KEY.request('/api/cron/facts-check?steps=4'))).catch(() => null); fx.db.fail.clear(); await check('4'); assert.deepEqual(leads(), [null, null, 'd2'], `after ${n}`)
    }
  })
  test('festival days: hidden, ruled out, joined by a person, or sold by us: left alone', async () => {
    fest(); T().listing_hides = [{ event_id: row('d1').id, reason: 'x' }]; await check('4'); assert.deepEqual(leads(), [null, null, 'd2'])
    const same = async (setUp: () => void, left: unknown[]) => { fest(); T().listing_hides = []; T().event_merge_reviews = []; T().ticket_types = []; setUp(); await check('4'); assert.deepEqual(leads(), left) }
    await same(() => { T().event_merge_reviews = [{ id: 1, event_ids: [row('d1').id, row('d3').id], status: 'not_duplicate' }] }, [null, null, null])
    await same(() => { T().ticket_types = [{ id: 't', event_id: row('d2').id }] }, [null, null, null])
    await same(() => { row('d2').organiser_id = 'org' }, [null, null, null])
    await same(() => { row('d1').merged_into = row('d2').id; T().event_merge_reviews = [{ id: 1, event_ids: [row('d1').id, row('d2').id], status: 'merged' }] }, ['d2', null, 'd2'])
  })
  test('a league match on two pages: joined with its links at one ground, not at two', async () => {
    const kick = ukTime(40, '15:00'); outside.set('https://fantasy.premierleague.com/api/bootstrap-static/', { teams: [{ id: 1, name: 'Everton' }, { id: 2, name: 'Fulham' }] }); outside.set('https://fantasy.premierleague.com/api/fixtures/?future=1', [{ id: 9, team_h: 1, team_a: 2, kickoff_time: kick, provisional_start_time: false }])
    const scene3 = (v: any) => { T().events = [tm('a', { title: 'Everton vs Fulham', start_date: kick, category: 'sports' }), gb('b', { title: 'Everton v Fulham', start_date: ukTime(41, '15:00'), venue_id: v.id, category: 'sports' })] }
    scene3(hall); await check('0'); assert.equal(row('b').merged_into, row('a').id); assert.equal(row('a').gigsberg_affiliate_url, row('b').gigsberg_affiliate_url)
    scene3(arena); assert.equal((await check('0')).fixturesToCheck, 1); assert.equal(row('b').merged_into, null)
  })
})
