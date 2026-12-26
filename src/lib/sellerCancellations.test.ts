import test from 'node:test'
import assert from 'node:assert/strict'
import { cancelledBySeller, type ShowRow } from './sellerCancellations.ts'

const row = (id: string, o: Partial<ShowRow>): ShowRow => ({ id, title: 'Trainspotting The Musical', venue_id: 'trn', start_date: '2027-01-18T19:30:00Z', status: 'cancelled', source: null, ...o })

test('Trainspotting: tourism copy is cancelled when every Ticketmaster performance that day is cancelled', () => {
  const rows = [row('tm1', {}), row('tm2', { start_date: '2027-01-18T14:00:00Z' }), row('council', { source: 'nottingham_council', status: 'upcoming', start_date: '2027-01-18T00:00:00Z' })]
  assert.deepEqual(cancelledBySeller(rows), ['council'])
})

test('kept when any seller listing that day is still on, when there is no seller listing, or another venue/day', () => {
  const council = row('council', { source: 'nottingham_council', status: 'upcoming', start_date: '2027-01-18T00:00:00Z' })
  assert.deepEqual(cancelledBySeller([row('tm1', {}), row('tm2', { status: 'on_sale', start_date: '2027-01-18T14:00:00Z' }), council]), [])
  assert.deepEqual(cancelledBySeller([council]), [])
  assert.deepEqual(cancelledBySeller([row('tm1', { venue_id: 'other' }), council]), [])
  assert.deepEqual(cancelledBySeller([row('tm1', { start_date: '2027-01-19T19:30:00Z' }), council]), [])
})
