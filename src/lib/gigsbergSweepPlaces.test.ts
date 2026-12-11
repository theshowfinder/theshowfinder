import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sweepPlaces } from './gigsbergSweepPlaces.ts'

test('cities first, then other towns once each, alphabetical', () => {
  const out = sweepPlaces(['London', 'Leeds'], ['Eastbourne', 'leeds', 'Watford', 'eastbourne', null, 'Salford', '  Hastings ', 'DE1 2AB', 'London, UK'])
  assert.deepEqual(out, ['London', 'Leeds', 'Eastbourne', 'Hastings', 'Salford', 'Watford'])
})

test('date windows: monthly for 6 months, then 3 months, covering the whole range', async () => {
  const { dateWindows } = await import('./gigsbergSweepPlaces.ts')
  const w = dateWindows('2026-12-11', '2028-12-11')
  assert.deepEqual(w[0], ['2026-12-11', '2027-01-10'])
  assert.deepEqual(w[5], ['2027-05-11', '2027-06-10'])
  assert.deepEqual(w[6], ['2027-06-11', '2027-09-10'])
  assert.equal(w.at(-1)![1], '2028-12-11')
  assert.equal(w.length, 13)
  for (let i = 1; i < w.length; i++) assert.equal(new Date(w[i][0]).getTime() - new Date(w[i - 1][1]).getTime(), 86_400_000)
})
