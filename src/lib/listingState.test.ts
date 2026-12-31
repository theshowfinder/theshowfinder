// One meaning per state, and every place that decides something from a status has to agree with it.
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { STATE, isOffStatus, listingState, type ListingState } from './listingState.ts'
import { LIVE_EVENT_STATUSES } from './listedEvents.ts'
import { ticketPurchaseDisabledStatus } from './eventPools.ts'
import { eventPageIndexable } from './pageValue.ts'
import { buildEventSchema } from './jsonld.ts'
import { buildShareText } from './shareText.ts'

const STATUS: Record<ListingState, string[]> = { live: ['upcoming', 'on_sale'], sold_out: ['sold_out'], cancelled: ['cancelled'], postponed: ['postponed'], unlisted: ['unlisted'] }
const soon = new Date(Date.now() + 60 * 86_400_000).toISOString()

describe('booking, discovery, sitemap and markup agree', () => {
  for (const [state, statuses] of Object.entries(STATUS) as Array<[ListingState, string[]]>) for (const status of statuses) test(`${status} = ${state}`, () => {
    const m = STATE[state]
    assert.equal(listingState({ status }), state)
    assert.equal(LIVE_EVENT_STATUSES.includes(status), m.discover, 'lists, city pages and sitemap')
    assert.equal(isOffStatus(status), !m.discover, 'tonight, briefs, tours, calendar')
    assert.equal(ticketPurchaseDisabledStatus(status), !m.book, 'ticket buttons')
    const page = { title: 'Fixture Show', status, start_date: soon, tickets_url: 'https://t.example/1', price_from: 20, doors_time: soon, support: ['X'], sellers: 2 }
    const indexed = eventPageIndexable(page as never, { duplicate: false, earlierPerformances: 0 })
    if (!m.index) assert.equal(indexed, false, 'noindex')
    const schema = buildEventSchema({ name: 'Fixture Show', url: 'https://x.example', startDate: soon, startTimeKnown: true, status, venue: { name: 'Hall', city: 'Derby' }, tickets: 'listed', category: 'concert' } as never) as { eventStatus?: string; offers?: unknown } | null
    assert.equal(schema?.eventStatus ?? null, m.schema && `https://schema.org/${m.schema}`, 'markup')
    assert.equal(!!schema?.offers, m.resale, 'an offer only where something can be bought')
  })
  test('the pages that may be indexed are the ones the table says', () => {
    const page = (status: string) => eventPageIndexable({ title: 'Fixture Show', status, start_date: soon, tickets_url: 'https://t.example/1', see_tickets_affiliate_url: 'https://s.example/1', price_from: 20, doors_time: soon, support: ['X'], age: '18+', otherDates: 5, venueFacts: true } as never, { duplicate: false, earlierPerformances: 0 })
    for (const [state, [status]] of Object.entries(STATUS) as Array<[ListingState, string[]]>) assert.equal(page(status), STATE[state].index, state)
  })
})
test('what the Ticketmaster check stored as cancelled plus a marker is unlisted; a stated cancellation is not', () => {
  const details = { removed_from_ticketmaster_at: '2026-12-01' }
  assert.equal(listingState({ status: 'cancelled', title: 'Act', details }), 'unlisted')
  assert.equal(listingState({ status: 'cancelled', title: 'CANCELLED - Act', details }), 'cancelled')
  assert.equal(listingState({ status: 'cancelled', title: 'Act' }), 'cancelled')
  assert.equal(listingState({ status: 'upcoming', title: 'Act', details }), 'live')
})
test('a status nobody has taught the site is never on sale', () => { assert.equal(isOffStatus('something_new'), true); assert.equal(ticketPurchaseDisabledStatus('something_new'), true) })
test('sharing an unlisted show does not say it is cancelled, or on sale', () => assert.doesNotMatch(buildShareText({ title: 'Act', venueName: 'Hall', city: 'Derby', startISO: soon, status: 'unlisted' }), /cancelled|Find tickets/i))
test('no other file tests for cancelled and postponed by hand: that list forgets the next state', () => {
  const files: string[] = []
  const walk = (d: string) => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = `${d}/${f.name}`; if (f.isDirectory()) walk(p); else if (/\.tsx?$/.test(f.name) && !/\.test\.ts$/.test(f.name)) files.push(p) } }
  walk('src')
  const byHand = /status\s*[!=]==\s*'cancelled'\s*(?:\|\||&&)[^\n]{0,40}status\s*[!=]==\s*'postponed'|\[\s*'cancelled',\s*'postponed'\s*\]\)?\.?(?:has|includes)|not\('status',\s*'in',\s*'\(cancelled|neq\('status',\s*'cancelled'\)/
  const found = files.filter(f => byHand.test(readFileSync(f, 'utf8')))
  assert.deepEqual(found, [])
})
