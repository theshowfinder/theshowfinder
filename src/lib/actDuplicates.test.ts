import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findActFolds, type ActShow } from './actDuplicates.ts'

const s = (id: string, source: string | null, start: string, city: string, venueId = city, title = 'Jack Whitehall: Bad Influence'): ActShow =>
  ({ id, title: source ? 'Jack Whitehall' : title, source, start, venueId, city, actId: 'jw' })

// Jack Whitehall, from the live data on 23 Dec 2026 (Geoff's report).
const shows: ActShow[] = [
  s('tm-cardiff-3pm', null, '2027-02-13T15:00:00Z', 'Cardiff'), s('tm-cardiff-8pm', null, '2027-02-13T20:00:00Z', 'Cardiff'),
  s('gb-cardiff', 'gigsberg', '2027-02-13T20:00:00Z', 'Cardiff'),
  s('tm-swansea-6', null, '2027-02-17T18:00:00Z', 'Swansea', 'sbsa'), s('tm-swansea-9', null, '2027-02-17T21:00:00Z', 'Swansea', 'sbsa'),
  s('gb-swansea', 'gigsberg', '2027-02-17T20:00:00Z', 'Swansea', 'swansea-arena'),
  s('tm-derby-2', null, '2027-02-28T14:00:00Z', 'Derby', 'vaillant'), s('tm-derby-7', null, '2027-02-28T19:00:00Z', 'Derby', 'vaillant'),
  s('tm-derby-premium', null, '2027-02-28T13:00:00Z', 'Derby', 'vaillant', 'Jack Whitehall: Bad Influence - Live Lounge Premium Package'),
  s('sh-derby', 'stubhub', '2027-02-07T19:00:00Z', 'Derby', 'vaillant'),
  s('tm-manc', null, '2027-01-02T18:00:00Z', 'Manchester', 'coop'), s('gb-manc', 'gigsberg', '2027-01-09T20:00:00Z', 'Manchester', 'coop'),
  s('tm-brum', null, '2027-01-16T20:00:00Z', 'Birmingham'),
]

test("Geoff's Jack Whitehall cases fold into the right performance", () => {
  const m = new Map(findActFolds(shows).map(f => [f.from.id, `${f.into.id} ${f.why}`]))
  assert.equal(m.get('gb-cardiff'), 'tm-cardiff-8pm same day')
  assert.equal(m.get('gb-swansea'), 'tm-swansea-9 same day')
  assert.equal(m.get('sh-derby'), 'tm-derby-7 check')
  assert.equal(m.get('gb-manc'), 'tm-manc check')
  assert.equal(m.size, 4)
})
test('left alone: another venue, two possible days, or no primary listing', () => {
  const other = [s('tm-a', null, '2027-01-02T20:00:00Z', 'Leeds', 'arena'), s('gb-a', 'gigsberg', '2027-01-20T20:00:00Z', 'Leeds', 'brudenell')]
  assert.equal(findActFolds(other).length, 0)
  const two = [s('tm-1', null, '2027-01-02T20:00:00Z', 'York'), s('tm-2', null, '2027-01-03T20:00:00Z', 'York'), s('gb', 'gigsberg', '2027-01-20T20:00:00Z', 'York')]
  assert.equal(findActFolds(two).length, 0)
  assert.equal(findActFolds([s('gb', 'gigsberg', '2027-01-20T20:00:00Z', 'Hull')]).length, 0)
})
test('sport: only the same match folds; another fixture or the women\'s game never', () => {
  const club = (id: string, source: string | null, title: string, start: string): ActShow => ({ id, title, source, start, venueId: 'ground', city: 'London', actId: 'spurs' })
  const rows = [
    club('tm-women', null, 'Tottenham Hotspur Women V Chelsea Women', '2027-01-31T14:00:00Z'),
    club('gb-sun', 'gigsberg', 'Tottenham Hotspur vs Sunderland', '2027-01-31T14:00:00Z'),
    club('tm-whu', null, 'West Ham v Swansea City', '2027-01-15T20:00:00Z'),
    club('gb-whu', 'gigsberg', 'West Ham United vs Swansea City', '2027-01-15T20:00:00Z'),
    club('gb-other', 'gigsberg', 'West Ham United vs Norwich City', '2027-02-15T20:00:00Z'),
  ]
  const m = findActFolds(rows.map(r => ({ ...r, actId: r.id.includes('whu') || r.id === 'gb-other' ? 'whu' : 'spurs' })))
  assert.deepEqual(m.map(f => `${f.from.id}>${f.into.id}`), ['gb-whu>tm-whu'])
})
