import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accuracyIssues } from './factsCheck.ts'

test('issues only above their thresholds', () => {
  const issues = accuracyIssues({ morning_gigs: 0, title_says_cancelled: 1, no_ticket_link: 24, stale_price: 38, duplicate_listings: 3, broken_out_links: '0' })
  assert.deepEqual(issues.map(i => i.key), ['facts:title_says_cancelled', 'facts:duplicate_listings', 'facts:stale_price'])
  assert.equal(issues[0].severity, 'high')
  assert.deepEqual(accuracyIssues(null), [])
})
