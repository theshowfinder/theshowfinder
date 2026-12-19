import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accuracyIssues, pickKeeper } from './factsCheck.ts'

test('issues only above their thresholds', () => {
  const issues = accuracyIssues({ morning_gigs: 0, title_says_cancelled: 1, no_ticket_link: 24, stale_price: 38, duplicate_listings: 3, broken_out_links: '0' })
  assert.deepEqual(issues.map(i => i.key), ['facts:title_says_cancelled', 'facts:duplicate_listings', 'facts:stale_price'])
  assert.equal(issues[0].severity, 'high')
  assert.deepEqual(accuracyIssues(null), [])
})

test('keep the listing with most sellers, then Ticketmaster, then oldest', () => {
  assert.equal(pickKeeper([
    { id: 'a', source: 'see_tickets', created_at: '2026-01-01', sellers: 1 },
    { id: 'b', source: null, created_at: '2026-02-01', sellers: 1 },
  ]).id, 'b')
  assert.equal(pickKeeper([
    { id: 'a', source: 'see_tickets', created_at: '2026-01-01', sellers: 2 },
    { id: 'b', source: null, created_at: '2026-02-01', sellers: 1 },
  ]).id, 'a')
})
