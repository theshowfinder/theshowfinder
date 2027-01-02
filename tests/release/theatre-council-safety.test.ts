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
const asked: string[] = [], realFetch = globalThis.fetch, redirects = new Map<string, string>()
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
    asked.push(url)
    const to = redirects.get(url), page = outside.get(to ?? url), res = new Response(page?.body ?? 'not found', { status: page?.status ?? 404 })
    return Object.defineProperty(res, 'url', { value: to ?? url })
  }
  spektrix = await import('@/lib/spektrixImport'); council = await import('@/lib/councilEvents')
})
after(async () => { globalThis.fetch = realFetch; await fx.close() })
beforeEach(() => {
  outside.clear(); redirects.clear(); fx.db.fail.clear(); fx.db.writes.length = 0; fx.db.unsupported.length = 0
  fx.db.tables = {
    venues: [derby, notts, home].map(v => ({ ...v })), events: [], listing_hides: [], event_canonical_map: [], artists: [], event_artists: [], local_event_urls: [], sync_log: [], council_sync_state: [{ id: 1, mode: 'live', max_removals_per_run: 50 }],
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
  test('what we hold and no longer list (a lounge, a class) is named with its status, and left alone', async () => {
    on('nottinghamplayhouse', { 'Real Show': [night(1, 100)] }); await run('nottinghamplayhouse')
    const row = events()[0]; Object.assign(row, { title: 'Lounge Experience', status: 'cancelled' })
    on('nottinghamplayhouse', { 'Lounge Experience': [night(1, 100)], 'Real Show': [night(2, 101)] })
    const r = await run('nottinghamplayhouse')
    assert.equal(r.heldButNotOurKind.length, 1); assert.match(r.heldButNotOurKind[0], /Lounge Experience .*\(cancelled\)/); assert.deepEqual([r.onAtSourceButHeldOff, r.notOnSource, row.status], [[], [], 'cancelled'])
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
  test('cancelled here with no record, and the theatre says cancelled: recorded, not counted as a new cancellation; live again: a person decides', async () => {
    on('derbytheatre', { 'Sister Act': [night(1, 100), night(2, 101)] }); await run('derbytheatre')
    const [row] = events(); row.status = 'cancelled'
    on('derbytheatre', { 'Sister Act': [night(1, 100, { cancelled: true }), night(2, 101)] }); const r = await run('derbytheatre')
    assert.deepEqual([r.cancelled, r.written, row.status, row.details.status_said.by, row.details.status_said.confirms], [0, 1, 'cancelled', 'spektrix/derby_theatre', true])
    assert.equal((await run('derbytheatre')).written, 0)
    on('derbytheatre', { 'Sister Act': [night(1, 100), night(2, 101)] }); const back = await run('derbytheatre')
    assert.equal(row.status, 'cancelled'); assert.match(back.onAtSourceButHeldOff[0], /who decided it first is not known/)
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
  test('another show in the building at the same time does not hide this one; the same show at another time is a question', async () => {
    const tm = (o: any) => event({ slug: `tm-${o.title}`, venue_id: derby.id, ticketmaster_id: `T-${o.title}`, start_date: ukTime(100, '19:30'), details: null, ...o })
    on('derbytheatre', { 'Sister Act': [night(1, 100)] })
    fx.db.tables.events = [tm({ title: 'An Evening with Jim Smith' })]; await run('derbytheatre'); assert.equal(events().length, 2)
    fx.db.tables.events = [tm({ title: 'Sister Act' })]; assert.equal((await run('derbytheatre')).alreadyListed, 1)
    fx.db.tables.events = [tm({ title: 'Sister Act', start_date: ukTime(100, '19:00') })]; const q = await run('derbytheatre')
    assert.equal(events().length, 1); assert.equal(q.needsReview.length, 1)
    fx.db.tables.events = [tm({ title: 'Sister Act', status: 'cancelled' })]; const c = await run('derbytheatre')
    assert.equal(events().length, 1); assert.equal(c.sellerConflicts.length, 1); assert.equal(events()[0].status, 'cancelled')
  })
  test('one performance id on two of our rows: neither is touched', async () => {
    const two = ['x', 'y'].map(p => event({ slug: p, title: `Sister Act ${p}`, venue_id: derby.id, start_date: ukTime(100, '19:30'), source: 'derby_theatre', source_url: `https://derbytheatre.co.uk/event/${p}/#${night(1, 0).id}`, details: null }))
    for (const o of [{ cancelled: true }, {}]) {   // told it is off, or told it is on with a new title: which row would it be?
      fx.db.tables.events = two.map(e => ({ ...e })); on('derbytheatre', { 'Sister Act': [night(1, 100, o)] })
      const r = await run('derbytheatre'); assert.deepEqual(events(), two); assert.equal(r.needsReview.length, 1); assert.deepEqual(r.notOnSource, [])
    }
  })

  describe('permission withdrawn', () => {
    const flag = (value: unknown) => { const u = 'https://system.spektrix.com/derbytheatre/api/v3/events', list = JSON.parse(outside.get(u)!.body); for (const e of list) if (e.name === 'Sister Act') { if (value === undefined) delete e.attribute_ThirdPartyListings; else e.attribute_ThirdPartyListings = value } outside.set(u, { status: 200, body: JSON.stringify(list) }) }
    const shows = { 'Sister Act': [night(1, 100), night(2, 101)], Dracula: [night(5, 110)] }
    const hides = () => fx.db.tables.listing_hides as any[]
    const start = async () => { on('derbytheatre', shows); await run('derbytheatre') }
    const look = () => events().map(e => [e.id, e.slug, e.status, e.source_url, e.own_ticket_url])

    test('said in so many words: exactly those performances are hidden, with the reason. Permission back: shown again, unchanged', async () => {
      await start(); const before = look(); flag(false)
      const r = await run('derbytheatre')
      assert.equal(r.permission.hidden.length, 2); assert.deepEqual(look(), before, 'id, address, status and link are kept')
      assert.deepEqual(hides().map(h => h.event_id).sort(), events().filter(e => e.title === 'Sister Act').map(e => e.id).sort())
      assert.ok(hides().every(h => h.hidden_by === 'theatre-permission' && /Permission withdrawn: derby_theatre/.test(h.reason))); assert.ok(events().filter(e => e.title === 'Sister Act').every(e => e.details.spektrix.withdrawn.how === 'hidden'))
      assert.equal((await run('derbytheatre')).written, 0, 'said again, nothing to do')
      flag(true); const b = await run('derbytheatre')
      assert.equal(b.permission.restored.length, 2); assert.deepEqual(hides(), []); assert.deepEqual(look(), before); assert.ok(events().every(e => !e.details.spektrix.withdrawn))
    })
    test('a mistake at the theatre cannot hide everything at once: 20 a run, and the run says what is left', async () => {
      on('derbytheatre', { 'Sister Act': Array.from({ length: 23 }, (_, i) => night(i, 100 + i)) }); await run('derbytheatre'); flag(false)
      const r = await run('derbytheatre', 'partial'); assert.deepEqual([hides().length, r.permission.hidden.length, r.notAttempted], [20, 20, 3])
      await run('derbytheatre'); assert.equal(hides().length, 23)
    })
    test('a missing flag, a failed show, a failed list or a performance not in the answer is not a withdrawal', async () => {
      await start(); const before = look(), none = (r: any) => { assert.deepEqual([hides(), r.permission.hidden, r.permission.linkRemoved], [[], [], []]); assert.deepEqual(look(), before) }
      for (const v of [undefined, null]) { flag(v); const r = await run('derbytheatre'); none(r); assert.equal(r.permission.notStated.length, 1); assert.deepEqual(r.notOnSource, []) }
      on('derbytheatre', { ...shows, 'Sister Act': 500 }); flag(false); none(await run('derbytheatre', 'partial'))
      outside.set('https://system.spektrix.com/derbytheatre/api/v3/events', { status: 500, body: '' }); assert.equal((await run('derbytheatre', 'failed')).permission.hidden.length, 0)
      on('derbytheatre', { ...shows, 'Sister Act': [night(8, 100)] }); flag(false); none(await run('derbytheatre'))
    })
    test('a page others sell from, or that stands for other listings, stays: only the theatre\'s link comes off, and goes back', async () => {
      await start(); const [a, b] = events().filter(e => e.title === 'Sister Act'); a.see_tickets_affiliate_url = 'https://s.example/1'
      events().push(event({ slug: 'folded', title: 'Sister Act', venue_id: derby.id, merged_into: b.id })); const links = [a.own_ticket_url, b.own_ticket_url]
      flag(false); const r = await run('derbytheatre')
      assert.deepEqual(hides(), []); assert.equal(r.permission.linkRemoved.length, 2); assert.deepEqual([a.own_ticket_url, b.own_ticket_url, a.see_tickets_affiliate_url, a.status], [null, null, 'https://s.example/1', 'upcoming'])
      flag(true); await run('derbytheatre'); assert.deepEqual([a.own_ticket_url, b.own_ticket_url], links)
    })
    test('a row folded into a seller\'s page, and a page hidden by a person, are left to them', async () => {
      await start(); const [a, b] = events().filter(e => e.title === 'Sister Act'), seller = event({ slug: 'tm', title: 'Sister Act', venue_id: derby.id, ticketmaster_id: 'T' }); events().push(seller); a.merged_into = seller.id
      hides().push({ event_id: b.id, reason: 'Not ours', hidden_by: 'admin' }); flag(false); await run('derbytheatre')
      assert.deepEqual(hides(), [{ event_id: b.id, reason: 'Not ours', hidden_by: 'admin' }]); assert.equal(a.details.spektrix.withdrawn, undefined)
      flag(true); await run('derbytheatre'); assert.equal(hides().length, 1, 'still hidden by the person')
    })
    test('cut short between hiding and recording it, the next run finishes; and so does the way back', async () => {
      await start(); flag(false); fx.db.fail.add('events:write=0')
      assert.equal((await run('derbytheatre', 'partial')).writeFailures.length, 3); assert.equal(hides().length, 2)
      fx.db.fail.clear(); await run('derbytheatre'); assert.ok(events().filter(e => e.title === 'Sister Act').every(e => e.details.spektrix.withdrawn))
      flag(true); fx.db.fail.add('events:write=0'); await run('derbytheatre', 'partial'); fx.db.fail.clear(); await run('derbytheatre')
      assert.deepEqual(hides(), []); assert.ok(events().every(e => !e.details.spektrix.withdrawn))
    })
  })

  test('report-only: nothing is written, and intended changes, conflicts, missing dates and permission are told apart', async () => {
    on('derbytheatre', { 'Sister Act': [night(1, 100), night(2, 101), night(3, 102)], Dracula: [night(5, 110)], Gone: [night(7, 120), night(8, 121)] }); await run('derbytheatre')
    const by = (n: number) => events().find(e => e.details.spektrix.instance.startsWith(String(900100 + n))); by(2).status = 'cancelled'
    on('derbytheatre', { 'Sister Act': [night(1, 100, { startUtc: ukTime(100, '19:00').replace('Z', '') }), night(2, 101), night(3, 102, { cancelled: true }), night(4, 103)], Dracula: 500, Gone: [night(8, 121)] })
    const u = 'https://system.spektrix.com/derbytheatre/api/v3/events', list = JSON.parse(outside.get(u)!.body); list[2].attribute_ThirdPartyListings = false; outside.set(u, { status: 200, body: JSON.stringify(list) })
    const all = JSON.stringify(fx.db.tables); fx.db.writes.length = 0
    const r = (await spektrix.importSpektrixVenues({ client: 'derbytheatre', dry: true })).venues[0]; noGaps()
    assert.equal(JSON.stringify(fx.db.tables), all); assert.deepEqual(fx.db.writes, [])
    assert.deepEqual(r.plan.map((p: any) => p.action).sort(), ['add', 'cancel', 'hide', 'update'])
    assert.deepEqual([r.onAtSourceButHeldOff.length, r.readFailures.length, r.permission.hidden.length, r.outcome], [1, 1, 1, 'partial'])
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
  test('the page says cancelled: cancelled, with who said it. Read again as "scheduled": still cancelled, and reported', async () => {
    fx.db.tables.events = [mine('a')]
    site({ a: [ld('The Fixture Players', ukTime(60, '19:30'), { status: 'EventCancelled' })] }); assert.equal((await run()).cancelled, 1)
    assert.equal(events()[0].status, 'cancelled'); assert.equal(events()[0].details.status_said.by, 'council/derby_council|derby')
    site({ a: [ld('The Fixture Players', ukTime(60, '19:30'))] }); const s = await run()
    assert.equal(events()[0].status, 'cancelled'); assert.equal(s.heldOff, 1); assert.match(s.notes[0], /without proof/)
  })
  test('a listing does not cancel what a ticket seller still sells, or what is sold out', async () => {
    fx.db.tables.events = [mine('a', { see_tickets_affiliate_url: 'https://s.example/1' }), mine('b', { title: 'Other Act', status: 'sold_out' })]
    site({ a: [ld('The Fixture Players', ukTime(60, '19:30'), { status: 'EventCancelled' })], b: [ld('Other Act', ukTime(60, '19:30'), { status: 'EventCancelled' })] })
    const s = await run(); assert.deepEqual(events().map(e => e.status), ['upcoming', 'sold_out']); assert.deepEqual([s.heldOff, s.cancelled], [2, 0])
  })
  test('the limit on cancellations holds on every path, and what is over it makes the run partial', async () => {
    fx.db.tables.council_sync_state[0].max_removals_per_run = 2
    const names = ['a', 'b', 'c', 'd'], off = Object.fromEntries(names.map(n => [n, [ld(`Act ${n}`, ukTime(60, '19:30'), { status: 'EventCancelled' })]]))
    const count = () => events().filter(e => e.status === 'cancelled').length
    for (const action of ['refresh', 'clean']) {
      fx.db.tables.events = names.map(n => mine(n, { title: `Act ${n}` })); site(off)
      const s = await run(action); assert.deepEqual([count(), s.cancelled, s.capHeld, s.outcome], [2, 2, 2, 'partial'], action)
    }
    await run('refresh'); assert.equal(count(), 4, 'the rest next time')
  })
  test('a show its seller holds as cancelled, postponed or gone is not added again: reported, with the seller\'s row named', async () => {
    const seller = (o: any) => event({ slug: 'tm', title: 'The Fixture Players', venue_id: derby.id, start_date: ukTime(60, '19:30'), ticketmaster_id: 'T1', status: 'cancelled', details: null, ...o })
    site({ a: [ld('The Fixture Players', ukTime(60, '19:30'))] })
    for (const o of [{}, { status: 'postponed' }, { details: { removed_from_ticketmaster_at: '2026-12-01' } }]) {
      const tm = seller(o); fx.db.tables.events = [tm]
      const s = await run(); assert.equal(s.sellerCancelled, 1); assert.equal(events().length, 1); assert.ok(s.notes[0].includes(tm.id))
    }
  })
  describe('a council moves a show to a new page (Exeter does this weekly: Melanie Baker, Allie Bailey)', () => {
    const on = () => ld('The Fixture Players', ukTime(60, '19:30')), tm = (o: any) => event({ slug: 'tm', title: 'The Fixture Players', venue_id: derby.id, start_date: ukTime(60, '19:30'), ticketmaster_id: 'T1', details: null, ...o })
    test('still on here: the same row and address on our site, with the new page\'s link', async () => {
      const old = mine('old'); fx.db.tables.events = [old]; site({ new: [on()] })
      const s = await run(); assert.equal(s.moved, 1)
      assert.deepEqual(events().map(e => [e.id, e.slug, e.status, e.source_url]), [[old.id, old.slug, 'upcoming', at('new')]])
      await run(); assert.equal(events().length, 1, 'nothing more on the next run')
      fx.db.tables.events = [mine('old')]; site({ new: [on()] }); redirects.set(at('old'), at('new')); await run(); assert.deepEqual(events().map(e => e.source_url), [at('new')], 'the old address leads to the new one')
    })
    test('stored as cancelled with no reason on record: the old page being gone does not prove the show is on. Reported, not listed', async () => {
      for (const ledger of [[], [{ url: at('old'), source_key: 'derby', state: 'gone', checked_at: '2026-12-16T13:18:09Z', start_date: null }]]) {
        outside.clear(); const old = mine('old', { status: 'cancelled', last_synced_at: '2026-12-16T13:18:08Z' }); fx.db.tables.events = [old]; fx.db.tables.local_event_urls = ledger; site({ new: [on()] })
        for (const again of [false, true]) {
          const s = (await council.syncCouncilEvents({ key: 'derby', budgetMs: 20_000 })).sources[0]; noGaps()
          assert.deepEqual(events().map(e => [e.source_url, e.status]), [[at('old'), 'cancelled']])
          if (!again) { assert.equal(s.needsReview, 1); assert.match(s.notes[0], /no reason on record.*another page/); assert.ok(s.notes[0].includes(old.id)) }
        }
      }
    })
    test('the council confirms a cancellation we had no reason for, then gives the show a new page: on record, and still off', async () => {
      const old = mine('old', { status: 'cancelled' }); fx.db.tables.events = [old]; fx.db.tables.council_sync_state[0].max_removals_per_run = 0
      site({ old: [ld('The Fixture Players', ukTime(60, '19:30'), { status: 'EventCancelled' })] }); const s = await run()
      assert.deepEqual([s.confirmed, s.cancelled, s.capHeld], [1, 0, undefined], 'nothing is taken off, so no limit applies')
      assert.deepEqual({ ...events()[0].details.status_said, at: 0 }, { said: 'cancelled', by: 'council/derby_council|derby', at: 0, confirms: true })
      const kept = JSON.stringify(events()[0].details); await run(); assert.equal(JSON.stringify(events()[0].details), kept, 'recorded once')
      outside.clear(); site({ new: [on()] }); const n = await run()
      assert.equal(events().length, 1); assert.equal(events()[0].status, 'cancelled'); assert.equal(n.sellerCancelled, 1)
    })
    test('a confirmed cancellation is not undone by a new page: said by the council, by a seller, or still on the old page', async () => {
      const said = { status_said: { said: 'cancelled', by: 'council/derby_council|derby', at: '2026-12-30T10:00:00Z' } }
      for (const [name, rows] of Object.entries({ council: [mine('old', { status: 'cancelled', details: said })], seller: [tm({ status: 'cancelled' })], 'seller and an old row': [tm({ status: 'cancelled' }), mine('old', { status: 'cancelled' })], 'a seller sells from the old row': [mine('old', { status: 'cancelled', see_tickets_affiliate_url: 'https://s.example/1' })] })) {
        outside.clear(); fx.db.tables.events = rows; site({ new: [on()] }); await run()
        assert.ok(events().length === rows.length && events().every(e => e.status === 'cancelled'), name)
      }
      outside.clear(); fx.db.tables.events = [mine('old', { status: 'cancelled' })]; site({ new: [on()] })
      outside.set(at('old'), { status: 200, body: `<html><script type="application/ld+json">${JSON.stringify([ld('The Fixture Players', ukTime(60, '19:30'), { status: 'EventCancelled' })])}</script></html>` })
      await run(); assert.equal(events().length, 1, 'the old page is still there')
    })
    const ledgerSays = (p: string, state: string) => ({ url: at(p), source_key: 'derby', state, checked_at: '2026-12-01T00:00:00Z', start_date: null })
    const keep = async (o: any = {}) => { const r = await council.syncCouncilEvents({ key: 'derby', budgetMs: 20_000, ...o }); noGaps(); return r.sources[0] }   // the page record stays between runs
    test('the old page cannot be read: nothing is decided, whatever was noted about it before, and it is asked again next time', async () => {
      for (const note of [[], [ledgerSays('old', 'gone')]]) {
        outside.clear(); fx.db.tables.events = [mine('old')]; fx.db.tables.local_event_urls = note; site({ new: [on()] }); outside.set(at('old'), { status: 503, body: '' })
        const s = await keep(); assert.deepEqual([events().length, events()[0].source_url, s.outcome, s.unclear], [1, at('old'), 'partial', 1])
        assert.ok(!fx.db.tables.local_event_urls.some((r: any) => r.url === at('new')), 'not recorded as read')
        outside.set(at('old'), { status: 404, body: '' }); await keep(); assert.equal(events()[0].source_url, at('new'))
      }
    })
    test('an old page noted as gone that is back, in the list or not, keeps its row', async () => {
      fx.db.tables.events = [mine('old')]; fx.db.tables.local_event_urls = [ledgerSays('old', 'gone')]; site({ old: [on()], new: [on()] })
      await keep(); assert.deepEqual(events().map(e => e.source_url), [at('old')], 'listed again')
      fx.db.tables.events = [mine('old')]; fx.db.tables.local_event_urls = [ledgerSays('old', 'gone')]; outside.clear(); site({ new: [on()] }); outside.set(at('old'), { status: 200, body: `<html><script type="application/ld+json">${JSON.stringify([on()])}</script></html>` })
      await keep(); assert.deepEqual(events().map(e => e.source_url), [at('old')], 'not in the list, but it answers')
      fx.db.tables.events = [mine('old')]; fx.db.tables.local_event_urls = []; outside.clear(); site({ old: 404, new: [on()] })
      assert.equal((await run()).duplicates, 1); assert.equal(events()[0].source_url, at('old'), 'still in the list: its own turn')
    })
    test('the look at the old page keeps to robots.txt, the time left and its own limit', async () => {
      const asks = () => asked.filter(u => u === at('old')).length, start = () => { asked.length = 0; outside.clear(); fx.db.tables.events = [mine('old')]; fx.db.tables.local_event_urls = []; site({ new: [on()] }) }
      start(); outside.set('https://council.example/robots.txt', { status: 200, body: 'User-agent: *\nDisallow: /events/old' })
      let s = await keep(); assert.match(s.notes[0], /robots/); assert.equal(events()[0].source_url, at('old')); assert.equal(s.moved, undefined)
      start(); const names = Array.from({ length: 23 }, (_, i) => `n${i}`)
      fx.db.tables.events = names.map((n, i) => mine(`old-${n}`, { title: `Act ${n}`, start_date: ukTime(60 + i, '19:30') })); site(Object.fromEntries(names.map((n, i) => [`new-${n}`, [ld(`Act ${n}`, ukTime(60 + i, '19:30'))]])))
      s = await keep(); assert.deepEqual([s.moved, s.notAttempted >= 3, s.outcome], [20, true, 'partial'], 'the limit')
      await keep(); assert.ok(events().length === 23 && events().every(e => e.source_url.includes('/new-')), 'the rest next time')
      start(); outside.set('https://council.example/robots.txt', { status: 200, body: 'User-agent: *\nCrawl-delay: 2' })
      s = await keep({ budgetMs: 1_500 }); assert.equal(asks(), 0, 'no time left for another request'); assert.equal(events()[0].source_url, at('old')); assert.ok(!fx.db.tables.local_event_urls.some((r: any) => r.url === at('new')))
    })
    test('cut short at any write, then run again and again: one row, its address kept, the new link', async () => {
      for (const fault of ['events:write=0', 'local_event_urls:write=0', 'local_event_sources:write=0']) {
        const old = mine('old'); outside.clear(); fx.db.tables.events = [old]; fx.db.tables.local_event_urls = []; site({ new: [on()] })
        fx.db.fail.add(fault); await keep(); fx.db.fail.clear()
        for (let i = 0; i < 2; i++) { await keep(); assert.deepEqual(events().map(e => [e.id, e.slug, e.status, e.source_url]), [[old.id, old.slug, 'upcoming', at('new')]], fault) }
      }
    })
    test('two pages that both stay up, and a matinee with a page of its own, change no row', async () => {
      fx.db.tables.events = [mine('old')]; site({ old: [on()], new: [on()] }); await run(); assert.deepEqual(events().map(e => e.source_url), [at('old')])
      fx.db.tables.events = [mine('old')]; outside.clear(); site({ new: [ld('The Fixture Players', ukTime(60, '14:30'))] }); await run()
      assert.deepEqual(events().map(e => [e.source_url, e.status]), [[at('old'), 'upcoming'], [at('new'), 'upcoming']])
    })
  })
  test('copies are judged by building, start and title', async () => {
    const other = venue({ id: '00000000-0000-4000-8000-0000000000e9', name: 'Guildhall Theatre', slug: 'guildhall-derby', city: 'Derby', postcode: 'DE1 3AH', lat: 52.99, lng: -1.6 }); fx.db.tables.venues.push(other)
    const at19 = ukTime(60, '19:30'), elsewhere = { ...ld('Cinderella', at19), location: { '@type': 'Place', name: other.name, address: { '@type': 'PostalAddress', streetAddress: 'Market Place', addressLocality: 'Derby', postalCode: 'DE1 3AH' } } }
    site({ a: [ld('Cinderella', at19)], b: [elsewhere] }); await run()
    assert.equal(events().length, 2, 'one title, one night, two theatres')
    fx.db.tables.events = []; site({ m: [ld('Cinderella', ukTime(60, '14:30'))], e: [ld('Cinderella', at19)] }); await run()
    assert.equal(events().length, 2, 'a page each for the matinee and the evening')
    fx.db.tables.events = []; site({ x: [ld('Cinderella', at19)], y: [ld('Cinderella', at19)] }); const s = await run()
    assert.equal(events().length, 1, 'one performance on two pages'); assert.equal(s.duplicates, 1)
    fx.db.tables.events = [event({ slug: 'tm', title: 'Cinderella', venue_id: derby.id, start_date: ukTime(60, '19:00'), ticketmaster_id: 'T1', details: null })]
    site({ x: [ld('Cinderella', at19)] }); const q = await run()
    assert.equal(events().length, 1); assert.equal(q.needsReview, 1); assert.match(q.notes[0], /nothing says one is the doors/)
    fx.db.tables.events = []; site({ m: [ld('Derek V Derek', ukTime(60, '15:00'))], e: [ld('Derek V Derek', at19)] }); await run()
    assert.equal(events().length, 2, 'a play with a V in its name is not a match, which is played once')
  })
  test('failed reads and records are never "ok": the ledger, the re-check, robots.txt, and pages left over', async () => {
    fx.db.tables.events = [mine('a')]; site({ a: [ld('The Fixture Players', ukTime(60, '19:30'))], b: [ld('B', ukTime(61, '19:30'))], c: [ld('C', ukTime(62, '19:30'))] })
    fx.db.fail.add('local_event_urls:write=0'); let s = await run(); fx.db.fail.clear()
    assert.deepEqual([s.outcome, s.ledgerErrors > 0], ['partial', true]); assert.match(s.incomplete.join(), /not saved/)
    fx.db.tables.events = [mine('gone-from-list')]; outside.set(at('gone-from-list'), { status: 503, body: '' }); s = await run()
    assert.deepEqual([s.outcome, s.unclear], ['partial', 1])
    fx.db.tables.events = []; fx.db.tables.local_event_urls = []; s = (await council.syncCouncilEvents({ key: 'derby', budgetMs: 20_000, maxPages: 1 })).sources[0]
    assert.deepEqual([s.outcome, s.fetched, s.notAttempted], ['partial', 1, 2])
    outside.set('https://council.example/robots.txt', { status: 503, body: '' }); fx.db.tables.events = []; s = await run()
    assert.equal(events().length, 0); assert.equal(s.outcome, 'partial'); assert.match(s.detail, /robots/)
  })
  test('report-only: nothing is written anywhere, and the report says what would be', async () => {
    const before = [mine('a', { title: 'Old Title' }), mine('b', { title: 'Act b' }), mine('c', { title: 'Act c', status: 'cancelled' }), mine('d', { title: 'Act d' })]
    const pages = { a: [ld('The Fixture Players', ukTime(60, '20:00'))], b: [ld('Act b', ukTime(60, '19:30'), { status: 'EventCancelled' })], c: [ld('Act c', ukTime(60, '19:30'))], d: 404, n: [{ ...ld('Brand New', ukTime(70, '19:30')), location: { '@type': 'Place', name: 'A New Hall', address: { '@type': 'PostalAddress', addressLocality: 'Derby', postalCode: 'DE22 1AA' } } }] }
    for (const how of ['dry', 'stored mode']) {
      fx.db.tables.events = before.map(e => ({ ...e })); site(pages); fx.db.tables.local_event_urls = []; fx.db.writes.length = 0
      fx.db.tables.council_sync_state[0].mode = how === 'dry' ? 'live' : 'dry'
      const all = JSON.stringify(fx.db.tables), s = (await council.syncCouncilEvents({ key: 'derby', budgetMs: 20_000, dry: how === 'dry' })).sources[0]; noGaps()
      assert.equal(JSON.stringify(fx.db.tables), all, how); assert.deepEqual(fx.db.writes, [])
      assert.deepEqual([...new Set(s.plan.map((p: any) => p.action))].sort(), ['add', 'new venue', 'status', 'update']); assert.ok(s.plan.some((p: any) => /start_date/.test(p.detail) && p.url === at('a'))); assert.equal(s.plan.filter((p: any) => p.action === 'status').length, 1); assert.equal(s.heldOff, 1); assert.equal(s.gone, 1)
    }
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
  test('a page that now gives a day already gone does not take a coming show off the site (Taskmaster, Manchester)', async () => {
    fx.db.tables.events = [mine('a')]; const was = events()[0].start_date; site({ a: [{ ...ld('The Fixture Players', ukTime(-3, '19:30')), endDate: ukTime(70, '19:30') }] })
    const s = await run(); assert.equal(events()[0].start_date, was); assert.equal(s.needsReview, 1); assert.match(s.notes[0], /start not moved/)
  })
  test('a page that now leads to another performance\'s page says nothing about this one (Jack Whitehall, Leeds)', async () => {
    for (const how of ['re-check', 'refresh', 'clean']) for (const status of ['EventScheduled', 'EventCancelled']) {
      fx.db.tables.events = [mine('jw', { start_date: ukTime(40, '00:00') })]; const was = JSON.stringify(events().map(e => [e.id, e.start_date, e.status]))
      site({ ...(how === 'refresh' ? { jw: 200 } : {}), other: [ld('Someone Else', ukTime(90, '19:30'))] })
      redirects.set(at('jw'), at('jw-2')); outside.set(at('jw-2'), { status: 200, body: `<html><script type="application/ld+json">${JSON.stringify([ld('The Fixture Players', ukTime(59, '00:00'), { status })])}</script></html>` })
      const s = await run(how === 'clean' ? 'clean' : 'refresh')
      assert.equal(JSON.stringify(events().filter(e => e.title === 'The Fixture Players').map(e => [e.id, e.start_date, e.status])), was, `${how} ${status}`); assert.equal(s.needsReview, 1, how); assert.match(s.notes.join(), /leads to another one/)
    }
    fx.db.tables.events = [mine('jw')]; site({}); redirects.set(at('jw'), at('bl')); outside.set(at('bl'), { status: 200, body: `<html><script type="application/ld+json">${JSON.stringify([ld('Baller League', ukTime(60, '19:30'), { status: 'EventCancelled' })])}</script></html>` })
    assert.equal((await run('clean')).cancelled, 0, 'another show the same day')
    // The same day under a tidier address is the same show, and is read as before.
    fx.db.tables.events = [mine('jw')]; site({}); redirects.set(at('jw'), at('jw-2')); outside.set(at('jw-2'), { status: 200, body: `<html><script type="application/ld+json">${JSON.stringify([ld('The Fixture Players', ukTime(60, '19:30'), { status: 'EventCancelled' })])}</script></html>` })
    assert.equal((await run('clean')).cancelled, 1)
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
    assert.equal(fx.db.tables.local_event_urls.length, 0, 'and its page is not recorded as read')
  })
  test('the same run again writes no new rows and changes no status', async () => {
    site({ a: [ld('The Fixture Players', ukTime(60, '14:30')), ld('The Fixture Players', ukTime(60, '19:30'))], b: [ld('Another Act', ukTime(61, '19:30'))] })
    const s = await run(); assert.equal(events().length, 3); assert.equal(s.outcome, 'ok')
    const look = () => events().map(e => [e.id, e.slug, e.status, e.source_url, Date.parse(e.start_date)]); const once = look()
    await run(); assert.deepEqual(look(), once)
  })
})
