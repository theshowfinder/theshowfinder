import { test } from 'node:test'
import assert from 'node:assert/strict'
import { doorsAndStart } from './timePairs.ts'

test('earlier is doors, later is start; only 15 min to 2 h apart', () => {
  assert.deepEqual(doorsAndStart('2027-11-17T18:30:00.000Z', '2027-11-17T19:30:00.000Z'), { doors: '2027-11-17T18:30:00.000Z', start: '2027-11-17T19:30:00.000Z' })
  assert.deepEqual(doorsAndStart('2027-11-17T19:30:00.000Z', '2027-11-17T18:30:00.000Z'), { doors: '2027-11-17T18:30:00.000Z', start: '2027-11-17T19:30:00.000Z' })
  assert.equal(doorsAndStart('2027-11-17T16:00:00Z', '2027-11-17T19:00:00Z'), null)
  assert.equal(doorsAndStart('2027-11-17T19:00:00Z', '2027-11-17T19:10:00Z'), null)
})
