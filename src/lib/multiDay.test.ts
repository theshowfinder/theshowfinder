import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { planFestivals, multiDayStem, multiDayLabel, groupMultiDay, pickDayKeeper, datesConfirmed, sortDayOptions } from './multiDay.ts'

test('stems and labels', () => {
  assert.equal(multiDayStem('Continental Cup Day 1'), 'Continental Cup')
  assert.equal(multiDayStem('Royal Ascot 2027 - Day 3'), 'Royal Ascot 2027')
  assert.equal(multiDayStem('Euro Hockey Champs: Day 9 - Women\'s Semi-Finals'), 'Euro Hockey Champs')
  assert.equal(multiDayLabel('Euro Hockey Champs: Day 9 - Women\'s Semi-Finals'), 'Day 9 - Women\'s Semi-Finals')
  assert.equal(multiDayStem('Country to Country 2027 - Friday Day Ticket'), 'Country to Country 2027')
  assert.equal(multiDayStem('Country to Country 2027 - 3 Day Ticket'), 'Country to Country 2027')
  assert.equal(multiDayLabel('Continental Cup Final 2027 - 4 Day Pass'), '4 Day Pass')
  assert.equal(multiDayStem('The Open Championship 2027 - Practice Day 2'), 'The Open Championship 2027')
  assert.equal(multiDayStem('Kali Malone - Night 1'), 'Kali Malone')
  assert.equal(multiDayStem('State Fayre 2027 - Saturday Day Tickets'), 'State Fayre 2027')
  // Not day tickets.
  assert.equal(multiDayStem('Day Ravies'), null)
  assert.equal(multiDayStem('Twelfth Night'), null)
  assert.equal(multiDayStem('Busted - The Night Driver Tour'), null)
  assert.equal(multiDayStem('A Day To Remember'), null)
  assert.equal(multiDayStem('Hot Wheels Monster Trucks Live: Colour Bash - Sunday 11 April AM Show'), null)
  assert.equal(multiDayStem('Takedown Festival 2027 - Friday Tickets'), 'Takedown Festival 2027')
})

const r = (id: string, title: string, start: string, venue = 'v1') => ({ id, title, venue_id: venue, start_date: start })

test('groups days of one event at one venue', () => {
  const rows = [
    r('1', 'Continental Cup Day 1', '2027-01-14T19:00:00Z'), r('3', 'Continental Cup Day 3', '2027-01-14T19:00:00Z'),
    r('2', 'Continental Cup Day 2', '2027-01-14T19:00:00Z'), r('4', 'Continental Cup Day 4', '2027-01-14T19:00:00Z'),
    r('5', 'Kali Malone - Night 1', '2027-01-28T19:30:00Z', 'v2'), r('6', 'Kali Malone - Night 2', '2027-01-29T19:30:00Z', 'v2'),
    r('7', 'Kali Malone - Night 1', '2027-01-28T19:30:00Z', 'v3'),          // another venue: alone
    r('8', 'Royal Ascot 2027 - Day 1', '2027-06-15T09:30:00Z'), r('9', 'Royal Ascot 2027 - Day 1', '2027-08-15T09:30:00Z'), // 2 months apart
  ]
  const g = groupMultiDay(rows)
  assert.equal(g.length, 2)
  assert.deepEqual(g[0].map(x => x.id), ['1', '2', '3', '4'])
  assert.deepEqual(g[1].map(x => x.id), ['5', '6'])
})

test('keeper is the first day still to come; dates confirmed only when days differ', () => {
  const now = Date.parse('2027-01-01T00:00:00Z')
  const cc = [r('2', 'Continental Cup Day 2', '2027-01-14T19:00:00Z'), r('p', 'Continental Cup - 4 Day Pass', '2027-01-14T19:00:00Z'), r('1', 'Continental Cup Day 1', '2027-01-14T19:00:00Z')]
  assert.equal(pickDayKeeper(cc, now)?.id, '1')
  assert.equal(datesConfirmed(cc), false)
  const ascot = [r('a1', 'Royal Ascot 2027 - Day 1', '2027-06-15T09:30:00Z'), r('a2', 'Royal Ascot 2027 - Day 2', '2027-06-16T09:30:00Z')]
  assert.equal(datesConfirmed(ascot), true)
  assert.equal(pickDayKeeper(ascot, Date.parse('2027-06-15T12:00:00Z'))?.id, 'a2')   // day 1 over: day 2 is kept
  assert.equal(pickDayKeeper(ascot, Date.parse('2027-07-01T00:00:00Z')), null)
  assert.deepEqual(sortDayOptions(cc).map(x => x.id), ['1', '2', 'p'])
})

describe('planFestivals', () => {
  const now = Date.parse('2027-06-02T00:00:00Z'), d = (n: number, o: object = {}) => ({ id: `d${n}`, title: `Fixture Fest - Day ${n}`, venue_id: 'v', start_date: `2027-06-0${n}T12:00:00Z`, merged_into: null, status: 'upcoming', ...o })
  const say = (rows: Parameters<typeof planFestivals>[0], settled?: Set<string>) => planFestivals(rows, settled, now).map(p => [p.keep.id, p.keep.merged_into, p.fold.map(f => f.id)])
  test('the first day is over: the next one opens again and the rest lead to it', () => {
    assert.deepEqual(say([d(1), d(2, { merged_into: 'd1' }), d(3, { merged_into: 'd1' })]), [['d2', 'd1', ['d3']]])
    assert.deepEqual(say([d(1), d(2, { status: 'cancelled' }), d(3, { merged_into: 'd1' })]), [['d3', 'd1', []]])
  })
  test('nothing left to do, or a page a person merged, or one that leads elsewhere', () => {
    assert.deepEqual(say([d(2), d(3, { merged_into: 'd2' })]), [])
    assert.deepEqual(say([d(1), d(2, { merged_into: 'd1' })], new Set(['d1', 'd2'])), [])
    assert.deepEqual(say([d(2, { merged_into: 'z' }), d(3)]), [])
  })
})
