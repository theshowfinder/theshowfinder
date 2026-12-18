import { test } from 'node:test'
import assert from 'node:assert/strict'

import { nudgeDue } from './payoutsNudgeDue.ts'

const DAY = 86_400_000

test('first reminder a day after listing, second three days later, then no more', () => {
  const t0 = Date.parse('2026-12-01T10:00:00Z')
  assert.equal(nudgeDue(t0, [], t0 + 2 * 3_600_000), null)
  assert.equal(nudgeDue(t0, [], t0 + DAY), 1)
  assert.equal(nudgeDue(t0, [t0 + DAY], t0 + 2 * DAY), null)
  assert.equal(nudgeDue(t0, [t0 + DAY], t0 + 4 * DAY + 1), 2)
  assert.equal(nudgeDue(t0, [t0 + DAY, t0 + 4 * DAY], t0 + 30 * DAY), null)
})
