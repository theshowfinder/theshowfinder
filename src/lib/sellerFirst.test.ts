import test from 'node:test'
import assert from 'node:assert/strict'
import { decidePair, type PairRow } from './sellerFirst.ts'

const now = Date.parse('2026-12-29T00:00:00Z')
const tm: PairRow = { id: 'tm', venue_id: 'attic', start_date: '2027-02-05T19:45:00Z', merged_into: null, status: 'upcoming', tickets_url: 'https://www.ticketmaster.co.uk/x', see_tickets_affiliate_url: 'https://www.awin1.com/y' }
const local: PairRow = { id: 'local', venue_id: 'attic', start_date: '2027-02-05T19:00:00Z', merged_into: null, status: 'upcoming' }

test('Red Richardson: the tourism copy folds into the Ticketmaster listing, whichever side it is on', () => {
  assert.deepEqual(decidePair(tm, local, now), { action: 'fold', keep: 'tm', fold: 'local' })
  assert.deepEqual(decidePair(local, tm, now), { action: 'fold', keep: 'tm', fold: 'local' })
})
test('two seller listings, or two local ones, stay for a person; other venue or day too', () => {
  assert.deepEqual(decidePair(tm, { ...local, stubhub_url: 'https://stubhub' }, now), { action: 'review' })
  assert.deepEqual(decidePair(local, { ...local, id: 'l2' }, now), { action: 'review' })
  assert.deepEqual(decidePair(tm, { ...local, venue_id: 'other' }, now), { action: 'review' })
  assert.deepEqual(decidePair(tm, { ...local, start_date: '2027-02-06T19:00:00Z' }, now), { action: 'review' })
})
test('closed when a listing is past, folded, cancelled or gone', () => {
  assert.deepEqual(decidePair(tm, { ...local, merged_into: 'x' }, now), { action: 'close' })
  assert.deepEqual(decidePair(tm, { ...local, status: 'cancelled' }, now), { action: 'close' })
  assert.deepEqual(decidePair({ ...tm, start_date: '2026-12-01T19:00:00Z' }, local, now), { action: 'close' })
  assert.deepEqual(decidePair(tm, null, now), { action: 'close' })
})
