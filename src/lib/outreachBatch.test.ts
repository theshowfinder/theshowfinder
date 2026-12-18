import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leadScore, leadWarnings, isGenericInbox } from './outreachBatch.ts'

const base = { business_name: 'The Bistro', email: 'info@bistro.co.uk', website: 'https://bistro.co.uk', contact_name: null, distance_label: 'a 4-minute walk from the Hall', category: 'Restaurant' }

test('named people with their own address come first', () => {
  const named = { ...base, contact_name: 'Sarah Jones', email: 'sarah@bistro.co.uk' }
  assert.ok(leadScore(named) > leadScore(base))
  assert.deepEqual(leadWarnings(named), [])
  assert.deepEqual(leadWarnings(base), ['no named person', 'general inbox'])
  assert.equal(isGenericInbox('hello@x.com'), true)
  assert.equal(isGenericInbox('sarah@x.com'), false)
})

test('hotels sink to the bottom', () => {
  assert.ok(leadScore({ ...base, category: 'Hotel' }) < leadScore(base))
})
