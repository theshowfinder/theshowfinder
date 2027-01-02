// The user's own Gigsberg listings (sync-gigsberg): which page each goes on comes from the shared matching, never a second guess.
import test, { before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { startFixtureDb } from './support/fixture-db.mjs'
import { event, venue, ukTime, ukDay } from './support/rows.mjs'
import { views } from './support/site-fixtures.mjs'

/* eslint-disable @typescript-eslint/no-explicit-any */
let fx: any, sync: any, selling: number[] = [], listingsStatus = 200
const realFetch = globalThis.fetch, hall = venue({}), T = () => fx.db.tables
const url = (id: number) => `https://gigsberg.com/tickets/tickets/tickets-tickets/show-${id}`
const show = (slug: string, time: string, o = {}) => event({ slug, title: 'Jimmy Carr', venue_id: hall.id, start_date: ukTime(40, time), ...o })
const cat = (id: number, e: any, o = {}) => ({ id, name: 'Jimmy Carr', venue: hall.name, event_date: ukDay(ukTime(40, '18:00')), matched_event_id: e?.id ?? null, match_status: e ? 'auto_matched' : 'no_match', ...o })
before(async () => {
  fx = await startFixtureDb({ tables: {}, views, rpc: {} })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: fx.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture', SUPABASE_SERVICE_ROLE_KEY: 'fixture', GIGSBERG_USER_ID: 'fixture', GIGSBERG_API_KEY: 'fixture' })
  globalThis.fetch = async (input: any, init?: any) => {
    const u = String(input?.url ?? input)
    if (u.startsWith(fx.url)) return realFetch(input, init)
    if (u.endsWith('/v1/auth')) return Response.json({ jwt: 'fixture' })
    if (u.endsWith('/v1/listing/search')) return Response.json({ items: selling.map((event_id, i) => ({ id: i, event_id, quantity: 2, tickets_sold: 0, active: true })), nextPage: null }, { status: listingsStatus })
    return new Response('not found', { status: 404 })
  }
  sync = (await import('@/lib/gigsberg')).syncGigsbergTickets
})
after(async () => { globalThis.fetch = realFetch; await fx.close() })
let early: any, late: any
beforeEach(() => {
  process.env.SELLER_IMPORT = 'live'; listingsStatus = 200; fx.db.fail.clear(); fx.db.writes.length = 0; fx.db.unsupported.length = 0
  early = show('early', '18:00'); late = show('late', '21:30')
  fx.db.tables = { venues: [{ ...hall }], events: [early, late], gigsberg_catalogue_events: [cat(1, early), cat(2, late)], gigsberg_event_links: [], gigsberg_sync_state: [{ id: 1 }], gigsberg_sync_log: [] }
})
const links = () => [early.gigsberg_url, late.gigsberg_url]

test('each listing goes on its own session, and a second run changes no link', async () => {
  selling = [2, 1]; let r = await sync(); assert.deepEqual(fx.db.unsupported, [])
  assert.deepEqual(links(), [url(1), url(2)]); assert.deepEqual([r.matched, r.errors], [2, 0])
  r = await sync(); assert.deepEqual([...links(), r.cleared], [url(1), url(2), 0])
})
test('the late show found on the early page is moved to its own; while only reporting it is left', async () => {
  selling = [2]; early.gigsberg_url = url(2); T().gigsberg_event_links = [{ event_id: early.id, gigsberg_event_id: '2' }]
  process.env.SELLER_IMPORT = ''; await sync(); assert.deepEqual(links(), [url(2), null])
  process.env.SELLER_IMPORT = 'live'; await sync(); assert.deepEqual(links(), [null, url(2)])
})
test('only reporting: nothing new is put on, a listing that no longer sells still comes off', async () => {
  process.env.SELLER_IMPORT = ''; selling = [1]; late.gigsberg_url = url(2); T().gigsberg_event_links = [{ event_id: late.id, gigsberg_event_id: '2' }]
  const r = await sync(); assert.deepEqual([...links(), r.cleared, r.reportOnly], [null, null, 1, true])
})
test('not matched, cancelled or on another day: no link', async () => {
  early.status = 'cancelled'; T().gigsberg_catalogue_events = [cat(1, early), cat(2, late, { event_date: ukDay(ukTime(41, '18:00')) }), cat(3, null)]
  selling = [1, 2, 3, 4]; const r = await sync()
  assert.deepEqual(links(), [null, null]); assert.deepEqual(r.unmatchedByReason, { not_in_catalogue: 1, no_page: 2, another_day: 1 })
})
test('an empty or failed answer, or a table that cannot be read, takes nothing off and is an error', async () => {
  const set = () => { T().gigsberg_event_links = Array.from({ length: 6 }, (_, i) => ({ event_id: i ? `x${i}` : early.id, gigsberg_event_id: '1' })); early.gigsberg_url = url(1) }
  set(); selling = []; await assert.rejects(sync())
  selling = [1]; listingsStatus = 500; await assert.rejects(sync()); listingsStatus = 200
  for (const t of ['gigsberg_event_links', 'gigsberg_catalogue_events', 'events']) { fx.db.fail.add(t); await assert.rejects(sync(), t); fx.db.fail.clear() }
  assert.equal(early.gigsberg_url, url(1)); assert.equal(T().gigsberg_event_links.length, 6)
})
test('a link that could not be written is counted', async () => { selling = [1]; fx.db.fail.add('events:write=0'); assert.equal((await sync()).errors, 1) })
