import test from 'node:test'
import assert from 'node:assert/strict'
import { statusChange } from './statusHold.ts'
const D = 'spektrix/derby_theatre', at = '2026-12-31T00:00:00Z', said = (by: string, s = 'cancelled') => ({ status_said: { said: s, by, at: '2026-12-20T00:00:00Z' }, promoter: 'X' })
const change = (status: string, details: Record<string, unknown> | null, says: string) => statusChange({ status, details }, says, D, 'spektrix', at)
test('a stated cancellation is stored with who said it, keeping other details; saying it again writes nothing', () => {
  const c = change('upcoming', { promoter: 'X' }, 'cancelled')
  assert.deepEqual(c.write, { status: 'cancelled', details: { promoter: 'X', status_said: { said: 'cancelled', by: D, at } } })
  assert.equal(statusChange({ status: 'cancelled', details: c.write!.details }, 'cancelled', D, 'spektrix', '2027-01-01T00:00:00Z').write, null)
})
test('"on" undoes only this source\'s own recorded cancellation', () => {
  const back = change('cancelled', said(D), 'upcoming')
  assert.deepEqual(back.write, { status: 'upcoming', details: { promoter: 'X' } })
  const other = change('cancelled', said('spektrix/nottingham_playhouse'), 'upcoming')
  assert.equal(other.write, null); assert.equal(other.held, true)
})
test('cancelled with no record of why: left alone and reported', () => { const c = change('cancelled', null, 'upcoming'); assert.equal(c.write, null); assert.equal(c.held, true) })
test('"on" for a live or sold-out row changes no status', () => { for (const s of ['upcoming', 'on_sale', 'sold_out']) assert.deepEqual(change(s, null, 'upcoming'), { write: null, held: false }) })
test('postponed and cancelled are kept apart', () => {
  assert.equal(change('postponed', said(D, 'postponed'), 'cancelled').write?.status, 'cancelled')
  assert.equal(change('cancelled', said('council/x'), 'postponed').write, null)
})
