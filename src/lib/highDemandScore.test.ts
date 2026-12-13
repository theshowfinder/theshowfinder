import test from 'node:test'
import assert from 'node:assert/strict'
import { demandScore, demandLabel } from './highDemandScore.ts'

const now = Date.parse('2026-12-13T12:00:00Z')
const base = { title: 'Mastodon', status: 'upcoming', start_date: '2027-03-30T19:00:00Z', gigsberg_available: true, stubhub: true }

test('needs resale tickets, a live status and a future date', () => {
  assert.equal(demandScore({ ...base, gigsberg_available: false, stubhub: false, status: 'sold_out' }, now), 0)
  assert.equal(demandScore({ ...base, status: 'cancelled', capacity: 20000 }, now), 0)
  assert.equal(demandScore({ ...base, start_date: '2026-12-01T19:00:00Z', capacity: 20000 }, now), 0)
})

test('packages, local and organiser listings never show', () => {
  assert.equal(demandScore({ ...base, title: 'Mastodon - Venue Premium Tickets', capacity: 20000 }, now), 0)
  assert.equal(demandScore({ ...base, title: 'Shared Lounge - Belfast Giants', status: 'sold_out' }, now), 0)
  assert.equal(demandScore({ ...base, source: 'organiser', status: 'sold_out' }, now), 0)
})

test('confirmed sold out always shows and ranks first', () => {
  const soldOut = demandScore({ ...base, status: 'sold_out', gigsberg_available: false }, now)
  const arena = demandScore({ ...base, capacity: 20000 }, now)
  assert.ok(soldOut > 0 && soldOut > arena)
})

test('a small show on one site only is not "high demand"; an arena show or a fresh on-sale on both is', () => {
  assert.equal(demandScore({ ...base, stubhub: false }, now), 0)
  assert.equal(demandScore(base, now), 0)
  assert.ok(demandScore({ ...base, capacity: 12000 }, now) >= 40)
  assert.ok(demandScore({ ...base, onsale_date: '2026-12-05T10:00:00Z' }, now) >= 40)
  assert.ok(demandScore({ ...base, stubhub: false, gigsberg_highlighted: true, gigsberg_highlight_until: '2026-12-14T00:00:00Z' }, now) > 0)
})

test('stadium shows outrank arena shows', () => {
  assert.ok(demandScore({ ...base, capacity: 90000 }, now) > demandScore({ ...base, capacity: 12000 }, now))
})

test('labels', () => {
  assert.equal(demandLabel({ status: 'sold_out' }), 'Sold out · resale available')
  assert.equal(demandLabel({ status: 'upcoming' }), 'High demand')
})
