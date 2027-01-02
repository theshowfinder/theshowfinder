import test from 'node:test'
import assert from 'node:assert/strict'
import { statusChange, type Speaker } from './statusHold.ts'
const at = '2026-12-31T00:00:00Z', said = (by: string, s = 'cancelled') => ({ status_said: { said: s, by, at: '2026-12-20T00:00:00Z' }, promoter: 'X' })
const theatre: Speaker = { source: 'spektrix', by: 'spektrix/derby_theatre', via: 'direct' }, council: Speaker = { source: 'council', by: 'council/derby_council|derby', via: 'feed' }
const change = (status: string, details: Record<string, unknown> | null, says: string, who = theatre) => statusChange({ status, details }, says, who, at)
test('a stated cancellation is stored with who said it, keeping other details; saying it again writes nothing', () => {
  const c = change('upcoming', { promoter: 'X' }, 'cancelled')
  assert.deepEqual(c.write, { status: 'cancelled', details: { promoter: 'X', status_said: { said: 'cancelled', by: theatre.by, at } } })
  assert.equal(change('cancelled', c.write!.details, 'cancelled').write, null)
})
test('a theatre\'s own system undoes its own recorded cancellation, nobody else\'s', () => {
  assert.deepEqual(change('cancelled', said(theatre.by), 'upcoming').write, { status: 'upcoming', details: { promoter: 'X' } })
  for (const by of ['spektrix/nottingham_playhouse', 'ticketmaster/ticketmaster', 'person/chris', 'something/new']) { const c = change('cancelled', said(by), 'upcoming'); assert.equal(c.write, null); assert.equal(c.held, true) }
})
test('a listings page read again never undoes a cancellation, even its own', () => {
  const c = change('cancelled', said(council.by), 'upcoming', council)
  assert.equal(c.write, null); assert.match(c.held ? c.why : '', /without proof/)
})
test('cancelled with no record of why: an explicit "cancelled" is recorded as confirming it, and it still does not come back', () => {
  assert.equal(change('cancelled', null, 'upcoming').held, true)
  for (const who of [theatre, council]) {
    const c = change('cancelled', { promoter: 'X' }, 'cancelled', who)
    assert.deepEqual(c, { write: { status: 'cancelled', details: { promoter: 'X', status_said: { said: 'cancelled', by: who.by, at, confirms: true } } }, held: false, confirms: true })
    assert.equal(change('cancelled', c.write!.details, 'cancelled', who).write, null, 'once')
    const back = change('cancelled', c.write!.details, 'upcoming', who); assert.ok(back.held && /not known/.test(back.why), 'who decided it first is unknown, so nobody undoes it here')
  }
  assert.equal(change('postponed', null, 'cancelled').held, true)
})
test('confirming: a higher source takes over a lower one\'s record, a lower one never touches a higher one\'s', () => {
  const up = change('cancelled', said(council.by), 'cancelled', theatre)
  assert.deepEqual([up.write?.details.status_said, 'confirms' in up && up.confirms], [{ said: 'cancelled', by: theatre.by, at }, true])
  for (const by of ['ticketmaster/ticketmaster', 'person/chris', 'spektrix/derby_theatre', 'something/new']) assert.deepEqual(change('cancelled', said(by), 'cancelled', council), { write: null, held: false }, by)
  for (const by of ['person/chris', 'something/new']) assert.deepEqual(change('cancelled', said(by), 'cancelled', theatre), { write: null, held: false }, by)
  const unknown = { status_said: { said: 'cancelled', by: council.by, at, confirms: true } }
  assert.equal((change('cancelled', unknown, 'cancelled', theatre).write?.details.status_said as { confirms?: true }).confirms, true, 'still unknown who was first')
})
test('a listings site does not take off what a seller sells, or overrule a seller or a person', () => {
  assert.equal(change('upcoming', null, 'cancelled', { ...council, sold: true }).held, true)
  assert.equal(change('sold_out', null, 'cancelled', council).held, true)
  assert.equal(change('postponed', said('ticketmaster/ticketmaster', 'postponed'), 'cancelled', council).held, true)
  assert.equal(change('postponed', said('person/chris', 'postponed'), 'cancelled', theatre).held, true)
  assert.equal(change('upcoming', null, 'cancelled', council).write?.status, 'cancelled', 'its own listing, sold by nobody')
})
test('the box office does take off what others still sell, and corrects a lower source', () => {
  assert.equal(change('sold_out', null, 'cancelled', { ...theatre, sold: true }).write?.status, 'cancelled')
  assert.equal(change('postponed', said(council.by, 'postponed'), 'cancelled').write?.status, 'cancelled')
  assert.equal(change('postponed', said(theatre.by, 'postponed'), 'cancelled').write?.status, 'cancelled')
})
test('"on" for a live or sold-out row changes no status', () => { for (const s of ['upcoming', 'on_sale', 'sold_out']) assert.deepEqual(change(s, null, 'upcoming'), { write: null, held: false }) })
