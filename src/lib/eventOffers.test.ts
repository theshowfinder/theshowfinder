import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { buildSiblingOffers, packageLabel, type SiblingEvent } from './eventOffers.ts'

const sib = (o: Partial<SiblingEvent>): SiblingEvent => ({
  id: 'x', slug: 'x', title: 'Jimmy Carr', start_date: '2026-11-20T19:30:00Z', source: null,
  tickets_url: null, see_tickets_affiliate_url: null, gigsberg_affiliate_url: null, is_package: false, ...o,
})
const none = { tickets_url: 'https://www.ticketmaster.co.uk/main', see_tickets_affiliate_url: null, gigsberg_affiliate_url: null }

describe('packageLabel', () => {
  test('uses the tail after the last separator', () => {
    assert.equal(packageLabel('Jimmy Carr - VIP Package'), 'VIP Package')
    assert.equal(packageLabel('Be Like Blippi: Lounge Package'), 'Lounge Package')
  })
  test('falls back to Package', () => assert.equal(packageLabel('Jimmy Carr'), 'Package'))
})

describe('buildSiblingOffers keeps every separate ticket link', () => {
  test('a package becomes a labelled ticketmaster option', () => {
    const o = buildSiblingOffers(none, [sib({ id: 'p', slug: 'p', title: 'Jimmy Carr - VIP Package', tickets_url: 'https://www.ticketmaster.co.uk/vip', is_package: true })])
    assert.equal(o.length, 1)
    assert.equal(o[0].label, 'VIP Package')
    assert.equal(o[0].url, 'https://www.ticketmaster.co.uk/vip')
  })
  test('See Tickets and Gigsberg rows add provider options only when the canonical lacks them', () => {
    const rows = [sib({ id: 'a', slug: 'a', source: 'see_tickets', see_tickets_affiliate_url: 'https://seetickets.com/e/1' }),
                  sib({ id: 'b', slug: 'b', gigsberg_affiliate_url: 'https://gigsberg.com/e/1' })]
    assert.deepEqual(buildSiblingOffers(none, rows).map(o => o.kind), ['see_tickets', 'gigsberg'])
    assert.deepEqual(buildSiblingOffers({ ...none, see_tickets_affiliate_url: 's', gigsberg_affiliate_url: 'g' }, rows), [])
  })
  test('duplicate urls, the canonical own url and over-long lists are dropped', () => {
    const rows = Array.from({ length: 12 }, (_, i) => sib({ id: `i${i}`, slug: `s${i}`, tickets_url: `https://tm/${i % 10}`, is_package: true, title: `T - P${i}` }))
    const o = buildSiblingOffers({ ...none, tickets_url: 'https://tm/0' }, rows)
    assert.ok(o.length <= 8)
    assert.ok(!o.some(x => x.url === 'https://tm/0'))
    assert.equal(new Set(o.map(x => x.url)).size, o.length)
  })
  test('a package\'s link is named as the package and does not stand in for that seller\'s ordinary tickets', () => {
    const rows = [sib({ id: 'p', slug: 'p', title: 'Jimmy Carr - VIP Package', start_date: '2026-11-20T19:00:00Z', stubhub_url: 'https://sh/vip', is_package: true }), sib({ id: 'n', slug: 'n', stubhub_url: 'https://sh/1', ttd_url: 'https://td/1' })]
    assert.deepEqual(buildSiblingOffers(none, rows).map(o => [o.kind, o.label]), [['stubhub', 'VIP Package'], ['stubhub', 'StubHub'], ['theatre_tickets_direct', 'Theatre Tickets Direct']])
  })
  test('a joined page still offers its own Ticketmaster listing, but only of the very same show', () => {
    const page = { ...none, id: 'c', title: 'Jimmy Carr', start_date: '2026-11-20T19:30:00Z' }, twin = { merged_into: 'c', tickets_url: 'https://tm/2', gigsberg_affiliate_url: 'https://gb/old' }
    assert.deepEqual(buildSiblingOffers(page, [sib(twin)]).map(o => o.label), ['Another Ticketmaster listing'])
    for (const other of [{ start_date: '2026-11-21T19:30:00Z' }, { title: 'Candlelight: Adele' }, { merged_into: 'z' }, { is_package: true }]) assert.deepEqual(buildSiblingOffers(page, [sib({ ...twin, ...other })]), [])
  })
  test('every booking slot is offered; a listing at the page\'s own doors time is not called a session', () => {
    const slots = Array.from({ length: 30 }, (_, i) => sib({ id: `s${i}`, slug: `s${i}`, title: 'Museum PEAK', start_date: new Date(Date.UTC(2026, 10, 20, 10, i * 15)).toISOString(), tickets_url: `https://tm/s${i}` }))
    assert.equal(buildSiblingOffers(none, slots).length, 30)
    assert.deepEqual(buildSiblingOffers({ ...none, start_date: '2026-11-20T19:30:00Z', doors_time: '2026-11-20T18:30:00Z' }, [sib({ tickets_url: 'https://tm/d', start_date: '2026-11-20T18:30:00Z' })]).map(o => o.label), ['Another Ticketmaster listing'])
  })
  test('a hotel bundle joined to its show is still offered there', () => {
    const page = { ...none, id: 'c', title: 'Madness', start_date: '2026-11-20T19:30:00Z' }, bundle = { merged_into: 'c', title: 'Madness - Official Ticket and Hotel Bundle', start_date: '2026-11-20T19:31:00Z', tickets_url: 'https://tm/hotel' }
    assert.deepEqual(buildSiblingOffers(page, [sib(bundle)]).map(o => [o.label, o.url]), [['Official Ticket and Hotel Bundle', 'https://tm/hotel']])
    assert.deepEqual(buildSiblingOffers({ ...page, title: 'Airbag' }, [sib(bundle)]), [])
  })
  test('two listings of one seller for the very same performance are both offered', () => {
    const page = { ...none, start_date: '2026-11-20T19:45:00Z', doors_time: '2026-11-20T19:00:00Z', see_tickets_affiliate_url: 'https://st/1' }
    assert.deepEqual(buildSiblingOffers(page, [sib({ start_date: '2026-11-20T19:00:00Z', see_tickets_affiliate_url: 'https://st/2' })]).map(o => [o.label, o.url]), [['Another See Tickets listing', 'https://st/2']])
    assert.equal(buildSiblingOffers({ ...page, start_date: '2026-11-20T19:00:00Z', doors_time: null }, [sib({ start_date: '2026-11-20T19:45:00Z', doors_time: '2026-11-20T19:00:00Z', see_tickets_affiliate_url: 'https://st/2' })]).length, 1)
    assert.deepEqual(buildSiblingOffers(page, [sib({ start_date: '2026-11-20T19:00:00Z', see_tickets_affiliate_url: 'https://st/1' })]), [])
  })
})
