import test from 'node:test'
import assert from 'node:assert/strict'
import { inventoryOutcome, sweepOutcome } from './gigsbergOutcome.ts'

const fine = { candidates: 0, errors: 0 }
test('the sweep: one place missed is partly done, all missed is a failure, none missed is a success', () => {
  assert.deepEqual(sweepOutcome({ failedCities: 0, errors: 0 }, fine), { success: true })
  assert.deepEqual(sweepOutcome({ failedCities: 1, failedWindows: 9, errors: 0 }, fine), { success: false, partial: true, error: '1 place not fully read (9 date ranges)' })
  assert.deepEqual(sweepOutcome({ failedCities: 40, errors: 0 }, fine), { success: false, error: 'no place could be read' })
  assert.equal(sweepOutcome({ failedCities: 0, errors: 2 }, fine).partial, true)
  assert.match(sweepOutcome({ failedCities: 0, errors: 0 }, { candidates: 13, errors: 13 }).error!, /13 of 13/)
  assert.match(sweepOutcome({ failedCities: 0, errors: 0 }, { candidates: 5, errors: 0, detail: 'control check failed; refreshing only, nothing removed' }).error!, /control check/)
})
test('ticket checks: any without an answer is partly done, most of them a failure', () => {
  assert.deepEqual(inventoryOutcome({ checked: 150, failed: 0, writeErrors: 0 }), { success: true })
  assert.deepEqual(inventoryOutcome({ checked: 150, failed: 1, writeErrors: 0 }), { success: false, partial: true, error: '1 of 150 ticket checks got no answer' })
  assert.equal(inventoryOutcome({ checked: 150, failed: 75, writeErrors: 0 }).partial, true)
  assert.equal(inventoryOutcome({ checked: 150, failed: 76, writeErrors: 0 }).partial, undefined)
  assert.equal(inventoryOutcome({ checked: 150, failed: 0, writeErrors: 1 }).partial, true)
})
