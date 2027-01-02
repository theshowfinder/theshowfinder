import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { planNightlyMerges, type PlanEvent } from './mergePlan.ts'

const derby = { id: 'dt', name: 'Derby Theatre', city: 'Derby', postcode: 'DE1 2NF' }
const academy = { id: 'a1', name: 'O2 Academy Birmingham', city: 'Birmingham', postcode: 'B1 1DB' }
const academy2 = { id: 'a2', name: 'O2 Academy2 Birmingham', city: 'Birmingham', postcode: 'B1 1DB' }
const url: Record<string, (id: string) => string> = { see_tickets: i => `https://www.seetickets.com/tour/${i}`, gigsberg: i => `https://gigsberg.com/tickets/x/show-${i}`, stubhub: i => `https://www.stubhub.co.uk/x/event/${i}/` }
const ev = (id: string, title: string, o: Partial<PlanEvent> = {}): PlanEvent => ({
  id, title, slug: id, status: 'upcoming', start_date: '2027-03-20T19:30:00Z', merged_into: null, is_addon: false, venue: derby, source: null, ticketmaster_id: o.source ? null : id.toUpperCase(), source_url: o.source ? (url[o.source] ?? (i => `https://visit.example/${i}`))(id) : null, ...o } as PlanEvent)
const plan = (rows: PlanEvent[], o: { hides?: string[]; no?: string[][] } = {}) => planNightlyMerges(rows, new Set(o.hides), o.no)
const folds = (rows: PlanEvent[], o = {}) => plan(rows, o).folds.map(f => `${f.drop}>${f.keep}`).sort()

describe('joined: certainly one performance', () => {
  test('a council copy and a resale copy go into the Ticketmaster page, whatever order they come in', () => {
    const rows = [ev('tm', 'The Fixture Players'), ev('co', 'The Fixture Players', { source: 'derby_council' }), ev('gb', 'The Fixture Players', { source: 'gigsberg' })]
    assert.deepEqual(folds(rows), ['co>tm', 'gb>tm']); assert.deepEqual(folds([...rows].reverse()), ['co>tm', 'gb>tm'])
  })
  test('two rooms of one building', () => assert.deepEqual(folds([ev('full', 'Airbag', { venue: academy2, tickets_url: 'https://www.ticketmaster.co.uk/x/event/1' }), ev('bare', 'Airbag', { venue: academy, source: 'see_tickets' })]), ['bare>full']))
  test('doors on one page and start on the other, when the page says so', () => assert.deepEqual(folds([ev('tm', 'Ed Gamble', { doors: '2027-03-20T18:30:00Z' }), ev('co', 'Ed Gamble', { source: 'derby_council', start_date: '2027-03-20T18:30:00Z' })]), ['co>tm']))
  test('of two equal pages the one others already lead to stays', () => assert.deepEqual(folds([ev('a', 'Act', { source: 'derby_council' }), ev('b', 'Act', { source: 'derby_council', folded: 1 })]), ['a>b']))
})

describe('never joined', () => {
  const none = (what: string, rows: PlanEvent[], asks = 0, o = {}) => test(what, () => { const p = plan(rows, o); assert.deepEqual(p.folds, []); assert.equal(p.questions.length, asks, JSON.stringify(p.questions)) })
  none('Candlelight: Queen and Adele, one building, one hour', [ev('q', 'Candlelight: A Tribute to Queen'), ev('a', 'Candlelight: A Tribute to Adele')])
  none('Twist Museum: three kinds of entry at one time', ['PEAK', 'STANDARD', 'Flexible Entry'].map((k, i) => ev(`t${i}`, `Twist Museum - London's Home of Illusions ${k}`)))
  none('Twist Museum: two slots of one product', [ev('a', 'Twist Museum STANDARD', { start_date: '2027-03-20T10:00:00Z' }), ev('b', 'Twist Museum STANDARD', { start_date: '2027-03-20T10:15:00Z' })])
  none('Brooke Combe: 17:00 and 19:45, from two sites', [ev('a', 'Brooke Combe', { source: 'liverpool_council', start_date: '2027-02-11T17:00:00Z' }), ev('b', 'Brooke Combe', { source: 'see_tickets', start_date: '2027-02-11T19:45:00Z' })], 1)
  none('the same panto in two theatres of one town', [ev('a', 'Cinderella', { venue: { id: 'p', name: 'London Palladium', city: 'London', postcode: 'W1F 7TF' } }), ev('b', 'Cinderella', { source: 'stubhub', venue: { id: 'r', name: 'Richmond Theatre', city: 'London', postcode: 'TW9 1QJ' } })])
  none('two acts in two rooms', [ev('a', 'Airbag', { venue: academy }), ev('b', 'Jake Bugg', { venue: academy2 })])
  none('days of one festival: they share a page on purpose (multiDay.ts)', [ev('a', 'Ashes Test - Day 1'), ev('b', 'Ashes Test - Day 1', { source: 'see_tickets' })])
  none('a page a person or the listings check hid', [ev('a', 'Act'), ev('b', 'Act', { source: 'derby_council' })], 0, { hides: ['a'] })
  none('a pair a person ruled out', [ev('a', 'Act'), ev('b', 'Act', { source: 'derby_council' })], 0, { no: [['b', 'a']] })
  none('no time on one side', [ev('a', 'Act'), ev('b', 'Act', { source: 'derby_council', start_date: '2027-03-20T00:00:00Z' })], 1)
  none('an hour apart and nothing says which is the doors time', [ev('a', 'Act'), ev('b', 'Act', { source: 'derby_council', start_date: '2027-03-20T18:30:00Z' })], 1)
})
test('Brooke Combe: the matinee copy joins the matinee, not the evening', () => {
  const mat = '2027-02-11T17:00:00Z', eve = '2027-02-11T19:45:00Z'
  assert.deepEqual(folds([ev('m1', 'Brooke Combe', { source: 'see_tickets', start_date: mat }), ev('e1', 'Brooke Combe', { source: 'see_tickets', start_date: eve }), ev('m2', 'Brooke Combe', { source: 'liverpool_council', start_date: mat })]), ['m2>m1'])
})

describe('extras go with their show only when there is one it can be', () => {
  const bundle = (o = {}) => ev('x', 'Madness - Official Ticket and Hotel Bundle', { start_date: '2027-03-20T19:31:00Z', ...o })
  test('a hotel bundle', () => assert.deepEqual(folds([ev('m', 'Madness'), bundle()]), ['x>m']))
  test('not with two performances that day, another building, another act, or a person\'s word', () => {
    assert.deepEqual(folds([ev('m', 'Madness', { start_date: '2027-03-20T14:30:00Z' }), ev('e', 'Madness'), bundle()]), [])
    assert.deepEqual(folds([ev('m', 'Madness', { venue: academy }), bundle()]), [])
    assert.deepEqual(folds([ev('m', 'Airbag'), bundle()]), [])
    assert.deepEqual(folds([ev('m', 'Madness'), bundle()], { no: [['x']] }), [])
  })
  test('a festival\'s tent does not go into another of its tickets', () => assert.deepEqual(folds([ev('b', 'Camp Fixture 2027 - Backstage BYO'), ev('x', 'Camp Fixture 2027 - Luxury Yurt')]), []))
})

describe('a cancelled page leads to the new one only when its own source, or a better one, lists it again', () => {
  const off = (o = {}) => ev('off', 'Act', { status: 'cancelled', ...o })
  test('Ticketmaster lists it again', () => assert.deepEqual(folds([off(), ev('new', 'Act')]), ['off>new']))
  test('a resale or tourism copy is no sign of that', () => { for (const source of ['stubhub', 'gigsberg', 'derby_council']) assert.deepEqual(folds([off(), ev('new', 'Act', { source })]), [], source) })
  test('a person\'s cancellation stands', () => assert.deepEqual(folds([off({ said: { by: 'person/chris' } }), ev('new', 'Act')]), []))
})
