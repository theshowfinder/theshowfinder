import { test } from 'node:test'
import assert from 'node:assert/strict'
import { earlierPerformanceCounts, isRepeatPerformance } from './repeatPerformances.ts'

const repeats = (rows: Parameters<typeof earlierPerformanceCounts>[0]) => new Set([...earlierPerformanceCounts(rows)].filter(([, n]) => isRepeatPerformance(n)).map(([slug]) => slug))

const mk = (n: number, title = 'Hamilton', venue = 'v1') => ({
  slug: `${title}-${n}`, title, venue_id: venue, start_date: `2027-01-${String(n).padStart(2, '0')}T19:30:00Z`,
})

test('only the soonest five performances of a long run stay indexable', () => {
  const rows = Array.from({ length: 9 }, (_, i) => mk(i + 1)).reverse()
  const drop = repeats(rows)
  assert.equal(drop.size, 4)
  assert.ok(!drop.has('Hamilton-1') && !drop.has('Hamilton-5'))
  assert.ok(drop.has('Hamilton-6') && drop.has('Hamilton-9'))
})

test('short runs, tours and different venues are untouched', () => {
  const tour = Array.from({ length: 5 }, (_, i) => mk(i + 1, 'Band', `v${i}`))
  const fiveNights = Array.from({ length: 5 }, (_, i) => mk(i + 1, 'Comic'))
  assert.equal(repeats([...tour, ...fiveNights]).size, 0)
})

test('counts match what the event page asks the database: equal title, same venue, strictly earlier', () => {
  const rows = [mk(1), mk(2), { ...mk(2), slug: 'same-minute' }, mk(3), { ...mk(4), title: 'HAMILTON', slug: 'other-spelling' }]
  assert.deepEqual(Object.fromEntries(earlierPerformanceCounts(rows)), { 'Hamilton-1': 0, 'Hamilton-2': 1, 'same-minute': 1, 'Hamilton-3': 3, 'other-spelling': 0 })
  const noVenue = Array.from({ length: 9 }, (_, i) => ({ ...mk(i + 1), venue_id: null }))
  assert.equal(repeats(noVenue).size, 0)
})

test('isRepeatPerformance flips at the sixth performance', () => {
  assert.equal(isRepeatPerformance(4), false)
  assert.equal(isRepeatPerformance(5), true)
})
