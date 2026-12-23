import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invariantIssues, beforeAfterLines } from './invariants.ts'

test('only rules above 0 become issues', () => {
  const issues = invariantIssues({ seller_date_mismatch: 145, merged_in_lists: 0, multiday_unfolded: '15' })
  assert.deepEqual(issues.map(i => i.key), ['invariant:seller_date_mismatch', 'invariant:multiday_unfolded'])
  assert.match(issues[0].message, /145 seller listings/)
  assert.deepEqual(invariantIssues(null), [])
})

test('before and after', () => {
  const lines = beforeAfterLines({ seller_date_mismatch: 145, time_pairs_pending: 74 }, { seller_date_mismatch: 3, time_pairs_pending: 0 })
  assert.ok(lines[0].startsWith('IMPROVED, NOT DONE') && lines[0].endsWith('145 -> 3'))
  assert.ok(lines[1].startsWith('OK') && lines[1].endsWith('74 -> 0'))
})
