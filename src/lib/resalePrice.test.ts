import { test } from 'node:test'
import assert from 'node:assert/strict'
import { plausibleResaleFrom } from './resalePrice.ts'

test('a resale price far beyond face value is left off; normal ones stay', () => {
  assert.equal(plausibleResaleFrom(482, 31), null)
  assert.equal(plausibleResaleFrom(120, 45), 120)
  assert.equal(plausibleResaleFrom('95', null), 95)
  assert.equal(plausibleResaleFrom(0, 20), null)
  assert.equal(plausibleResaleFrom(null, 20), null)
})
