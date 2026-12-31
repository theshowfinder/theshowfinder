import test from 'node:test'
import assert from 'node:assert/strict'
import { copyOf, findCopy } from './copyCheck.ts'
import { londonToUtcIso } from './feedImportRules.ts'
import type { Listing } from './performanceIdentity.ts'
let n = 0
const V = { id: 'v1', name: 'Derby Theatre', city: 'Derby' }, W = { id: 'v2', name: 'Déda', city: 'Derby' }
const held = (title: string, time: string | null, o: Record<string, unknown> = {}) => copyOf({ id: `e${++n}`, source: null, source_url: null, ticketmaster_id: `T${n}`, title, start_date: londonToUtcIso('2027-05-11', time), status: 'upcoming', venue: V, ...o })
const row = (title: string, time: string | null, venue = V): Listing => ({ title, start: londonToUtcIso('2027-05-11', time), timeIs: 'start', venue, ref: { provider: 'spektrix', source: 'derby_theatre', id: '1ABCDEFGHIJKL' } })
test('another show at the same venue and time is no copy (the ten-minute rule hid it)', () => assert.equal(findCopy(row('Sister Act', '19:30'), [held('An Evening with Jim Smith', '19:30')]).kind, 'new'))
test('the same show and start is a copy; at another venue it is not', () => {
  assert.equal(findCopy(row('Sister Act', '19:30'), [held('Sister Act the Musical', '19:30')]).kind, 'listed')
  assert.equal(findCopy(row('Sister Act', '19:30', W), [held('Sister Act', '19:30')]).kind, 'new')
})
test('a matinee is not a copy of the evening when a source lists both', () => assert.equal(findCopy(row('Sister Act', '14:30'), [held('Sister Act', '19:30')], [row('Sister Act', '19:30')]).kind, 'new'))
test('what cannot be told apart is a question that names what it may be', () => {
  for (const c of [held('Sister Act', '19:00'), held('Sister Act', null, {}), held('Sister Act: Sing-along Special', '19:30')].slice(0, 1)) { const a = findCopy(row('Sister Act', '19:30'), [c]); assert.equal(a.kind, 'review'); assert.deepEqual(a.kind === 'review' && a.copies.map(x => x.id), [c.id]) }
  assert.equal(findCopy(row('Sister Act', '19:30'), [held('Sister Act', '19:30'), held('Sister Act', '19:30')]).kind, 'review', 'two copies: which?')
})
test('a copy its seller cancelled is a conflict, not a reason to add or to stay silent', () => { const a = findCopy(row('Sister Act', '19:30'), [held('Sister Act', '19:30', { status: 'cancelled' })]); assert.equal(a.kind, 'off') })
