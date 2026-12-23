import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveTimes, keepResolvedTimes } from './timeResolve.ts'

test('two times 30 minutes apart are doors and start', () => {
  const r = resolveTimes([{ source: 'ticketmaster', hhmm: '18:00' }, { source: 'see_tickets', hhmm: '18:30' }])
  assert.deepEqual([r.doors, r.start, r.how], ['18:00', '18:30', 'pair'])
})
test('order of claims does not matter', () => {
  const r = resolveTimes([{ source: 'see_tickets', hhmm: '19:30' }, { source: 'ticketmaster', hhmm: '18:30' }])
  assert.deepEqual([r.doors, r.start], ['18:30', '19:30'])
})
test('a 5 minute difference is noise: most common wins, then the trusted source', () => {
  assert.deepEqual(resolveTimes([{ source: 'gigsberg', hhmm: '19:05' }, { source: 'ticketmaster', hhmm: '19:00' }]).start, '19:00')
  assert.deepEqual(resolveTimes([{ source: 'gigsberg', hhmm: '19:05' }, { source: 'stubhub', hhmm: '19:05' }, { source: 'ticketmaster', hhmm: '19:00' }]).start, '19:05')
})
test('agreeing sources', () => {
  const r = resolveTimes([{ source: 'ticketmaster', hhmm: '19:00' }, { source: 'see_tickets', hhmm: '19:00:00' }])
  assert.deepEqual([r.start, r.doors, r.how], ['19:00', null, 'agreed'])
})
test('more than 2 hours away is an outlier, not shown', () => {
  const r = resolveTimes([{ source: 'ticketmaster', hhmm: '19:30' }, { source: 'see_tickets', hhmm: '19:30' }, { source: 'gigsberg', hhmm: '14:00' }])
  assert.equal(r.start, '19:30'); assert.equal(r.doors, null); assert.equal(r.outliers.length, 1)
})
test('a labelled start wins and the earlier time becomes doors', () => {
  const r = resolveTimes([{ source: 'organiser', hhmm: '20:00', label: 'start' }, { source: 'ticketmaster', hhmm: '19:00' }])
  assert.deepEqual([r.doors, r.start, r.how], ['19:00', '20:00', 'labelled'])
})
test('a labelled doors time and a later time', () => {
  const r = resolveTimes([{ source: 'current', hhmm: '18:30', label: 'doors' }, { source: 'current', hhmm: '19:30' }, { source: 'see_tickets', hhmm: '19:30' }])
  assert.deepEqual([r.doors, r.start], ['18:30', '19:30'])
})
test('stable: the resolved answer fed back in gives the same answer', () => {
  const first = resolveTimes([{ source: 'ticketmaster', hhmm: '18:30' }, { source: 'see_tickets', hhmm: '19:30' }])
  const again = resolveTimes([{ source: 'current', hhmm: first.doors, label: 'doors' }, { source: 'current', hhmm: first.start }, { source: 'see_tickets', hhmm: '19:30' }])
  assert.deepEqual([again.doors, again.start], [first.doors, first.start])
})
test('placeholders and premium packages are ignored', () => {
  const r = resolveTimes([{ source: 'ticketmaster', hhmm: '00:00' }, { source: 'ticketmaster', hhmm: '12:00', title: 'PAW Patrol - Venue Premium Ticket' }, { source: 'see_tickets', hhmm: '14:30' }])
  assert.deepEqual([r.start, r.doors, r.how], ['14:30', null, 'single'])
  assert.equal(resolveTimes([{ source: 'x', hhmm: '00:00' }]).how, 'none')
})
test('three times within 2 hours: earliest doors, best-supported later time is the start', () => {
  const r = resolveTimes([{ source: 'ticketmaster', hhmm: '18:00' }, { source: 'see_tickets', hhmm: '19:00' }, { source: 'stubhub', hhmm: '19:00' }, { source: 'gigsberg', hhmm: '19:30' }])
  assert.deepEqual([r.doors, r.start], ['18:00', '19:00'])
})
test('keepResolvedTimes: Ticketmaster re-sending its doors time keeps the pair', () => {
  const existing = { start_date: '2027-01-20T19:30:00.000Z', doors_time: '2027-01-20T18:30:00.000Z' }
  assert.deepEqual(keepResolvedTimes(existing, { start_date: '2027-01-20T18:30:00Z', doors_time: null }), existing)
  assert.deepEqual(keepResolvedTimes(existing, { start_date: '2027-01-20T19:30:00Z', doors_time: null }), existing)
})
test('keepResolvedTimes: a new time or a new date is taken', () => {
  const existing = { start_date: '2027-01-20T19:30:00.000Z', doors_time: '2027-01-20T18:30:00.000Z' }
  assert.equal(keepResolvedTimes(existing, { start_date: '2027-01-21T18:30:00Z', doors_time: null }).start_date, '2027-01-21T18:30:00Z')
  assert.equal(keepResolvedTimes(existing, { start_date: '2027-01-20T20:00:00Z', doors_time: null }).start_date, '2027-01-20T20:00:00Z')
  assert.equal(keepResolvedTimes(null, { start_date: 'x', doors_time: null }).start_date, 'x')
})

// decideEventTime: cases taken from the live data on 23 Dec 2026.
import { decideEventTime, timeFromTitle } from './timeResolve.ts'
const row = (o: Partial<Parameters<typeof decideEventTime>[0]>) => ({ title: 'Show', source: null, category: 'concert', current: '19:00', currentDoors: null, multi_show: false, claims: [], ...o })

test('Ticketmaster 19:00, See Tickets 19:30: doors 19:00, start 19:30', () => {
  assert.deepEqual(decideEventTime(row({ claims: [{ source: 'see_tickets', hhmm: '19:30' }] })), { start: '19:30', doors: '19:00', how: 'pair' })
})
test('applying the answer and deciding again changes nothing (no flip-flop)', () => {
  assert.equal(decideEventTime(row({ current: '19:30', currentDoors: '19:00', claims: [{ source: 'see_tickets', hhmm: '19:30' }] })), null)
})
test('a council listing with no time takes the seller time', () => {
  assert.deepEqual(decideEventTime(row({ source: 'glasgow_council', current: '00:00', claims: [{ source: 'see_tickets', hhmm: '19:30' }] })), { start: '19:30', doors: null, how: 'single' })
})
test('football: no doors; two sellers agreeing on a TV kick-off move it', () => {
  assert.deepEqual(decideEventTime(row({ title: 'Coventry City vs Everton', category: 'sports', source: 'gigsberg', current: '15:00', claims: [{ source: 'gigsberg', hhmm: '12:30' }, { source: 'stubhub', hhmm: '12:30' }] })), { start: '12:30', doors: null, how: 'agreed' })
  assert.equal(decideEventTime(row({ title: 'Spurs vs Liverpool', category: 'sports', current: '15:00', claims: [{ source: 'stubhub', hhmm: '16:30' }] })), null)
})
test('one seller alone cannot move a show more than 2 hours: reported instead', () => {
  const d = decideEventTime(row({ source: 'sheffield_council', current: '13:00', claims: [{ source: 'see_tickets', hhmm: '19:30' }] }))
  assert.ok(d && 'report' in d)
})
test('a feed that writes 8pm as 08:00 does not undo the evening time', () => {
  assert.equal(decideEventTime(row({ source: 'see_tickets', current: '20:00', claims: [{ source: 'see_tickets', hhmm: '08:00' }] })), null)
})
test('two performances that day, matinee titles and premium packages are left alone', () => {
  assert.equal(decideEventTime(row({ multi_show: true, claims: [{ source: 'see_tickets', hhmm: '19:30' }] })), null)
  assert.equal(decideEventTime(row({ title: 'Mark Simmons - Evening Show', claims: [{ source: 'see_tickets', hhmm: '19:30' }] })), null)
  assert.equal(decideEventTime(row({ title: 'PAW Patrol - Venue Premium Ticket', claims: [{ source: 'see_tickets', hhmm: '19:30' }] })), null)
})
test('a time in the title is the start; a band name is not a time', () => {
  assert.equal(timeFromTitle('JTT Comedy Club Special Chloe Petts Nottingham 7pm'), '19:00')
  assert.equal(timeFromTitle('The Bluetones - Q&A - 2pm'), '14:00')
  assert.equal(timeFromTitle('4am Kru'), null)
  assert.equal(decideEventTime(row({ title: 'Chloe Petts Nottingham 7pm', source: 'see_tickets', current: '19:00', claims: [{ source: 'see_tickets', hhmm: '21:00' }] })), null)
})
test('a show we hold doors + start for keeps them when Ticketmaster labels its doors', () => {
  assert.equal(decideEventTime(row({ current: '18:30', currentDoors: '18:00', claims: [{ source: 'see_tickets', hhmm: '18:00' }, { source: 'stubhub', hhmm: '19:30' }, { source: 'gigsberg', hhmm: '19:30' }] })), null)
})
