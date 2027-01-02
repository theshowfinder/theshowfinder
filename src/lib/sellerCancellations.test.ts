import test from 'node:test'
import assert from 'node:assert/strict'
import { cancelledBySeller, type CancelRow } from './sellerCancellations.ts'

const venue = { id: 'trn', name: 'Theatre Royal Nottingham', city: 'Nottingham', postcode: 'NG1 5ND' }
const row = (id: string, o: Partial<CancelRow>): CancelRow => ({ id, title: 'Trainspotting The Musical', slug: id, venue, start_date: '2027-01-18T19:30:00Z', status: 'cancelled', source: null, source_url: null, ticketmaster_id: id, merged_into: null, is_addon: false, ...o } as CancelRow)
const council = (o: Partial<CancelRow> = {}) => row('council', { source: 'nottingham_council', source_url: 'https://visit.example/t', ticketmaster_id: null, status: 'upcoming', start_date: '2027-01-18T00:00:00Z', ...o })
const ids = (rows: CancelRow[]) => cancelledBySeller(rows).map(c => c.id)

test('Trainspotting: the tourism copy goes off when every Ticketmaster performance that day is cancelled', () => {
  assert.deepEqual(ids([row('tm1', {}), row('tm2', { start_date: '2027-01-18T14:00:00Z' }), council()]), ['council'])
  assert.deepEqual(ids([row('tm1', {}), council()]), ['council'])
})
test('a cancelled matinee does not take the evening with it', () => {
  const matinee = row('tm1', { start_date: '2027-01-18T14:00:00Z' })
  assert.deepEqual(ids([matinee, council({ start_date: '2027-01-18T19:30:00Z' })]), [])
  assert.deepEqual(ids([matinee, council({ start_date: '2027-01-18T14:00:00Z' })]), ['council'])
})
test('kept when a seller still has it, when no seller lists it, or for another venue, day or show', () => {
  assert.deepEqual(ids([row('tm1', {}), row('tm2', { status: 'on_sale', start_date: '2027-01-18T14:00:00Z' }), council()]), [])
  assert.deepEqual(ids([council()]), [])
  assert.deepEqual(ids([row('tm1', { venue: { ...venue, id: 'other', name: 'Nottingham Playhouse', postcode: 'NG1 5AF' } }), council()]), [])
  assert.deepEqual(ids([row('tm1', { start_date: '2027-01-19T19:30:00Z' }), council()]), [])
  assert.deepEqual(ids([row('tm1', { title: 'Dracula' }), council()]), [])
})
test('a listing that only left Ticketmaster, or was off before anyone said why, is no statement', () => {
  assert.deepEqual(ids([row('tm1', { goneFromTicketmaster: true }), council()]), [])
  assert.deepEqual(ids([row('th', { source: 'nottingham_playhouse', ticketmaster_id: null, source_url: 'https://x.example/#1' }), council()]), [])
})
