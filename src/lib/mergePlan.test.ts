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

describe('two legitimate ticket options are never reduced to one by the job', () => {
  const two = (a: object, b: object, source = 'derby_council') => plan([ev('a', 'Act', { links: { source: null, ...a } }), ev('b', 'Act', { source, links: { source, ...b } })])
  test('different links of one seller, or different booking pages: both pages stay and a person is asked', () => {
    for (const [a, b] of [[{ tickets_url: 'https://tm/1' }, { tickets_url: 'https://tm/2' }], [{ stubhub_url: 'https://sh/1' }, { stubhub_url: 'https://sh/2' }], [{ viagogo_url: 'https://v/1' }, { viagogo_url: 'https://v/2' }], [{ own_ticket_url: 'https://a.example/x' }, { own_ticket_url: 'https://b.example/x' }]]) {
      const p = two(a, b); assert.deepEqual(p.folds, []); assert.match(p.questions[0].why, /two different .* which one stays/)
    }
  })
  test('the same address written differently, or links of different sellers, do not stand in the way', () => {
    assert.equal(two({ tickets_url: 'https://tm/1?utm_source=x' }, { tickets_url: 'https://www.tm/1/' }).folds.length, 1)
    assert.equal(two({ tickets_url: 'https://tm/1' }, { see_tickets_affiliate_url: 'https://st/1' }).folds.length, 1)
  })
  test('three pages: the clash is between the two that would both go', () => {
    const p = plan([ev('a', 'Act'), ev('b', 'Act', { source: 'see_tickets', links: { gigsberg_affiliate_url: 'https://gb/1' } }), ev('c', 'Act', { source: 'gigsberg', links: { gigsberg_affiliate_url: 'https://gb/2' } })])
    assert.deepEqual([p.folds.length, p.questions.length], [0, 1])
  })
})

describe('a page that sells tickets itself', () => {
  test('takes no part in any join, on either side, and the double is asked about', () => {
    for (const d of ['a', 'b']) {
      const p = plan([ev('a', 'Act', { direct: d === 'a' }), ev('b', 'Act', { source: 'derby_council', direct: d === 'b' })])
      assert.deepEqual(p.folds, []); assert.match(p.questions[0].why, /sells tickets itself/)
    }
    assert.deepEqual(folds([ev('m', 'Madness', { direct: true }), ev('x', 'Madness - Official Ticket and Hotel Bundle')]), [])
  })
})

describe('a cancelled page and a live one for the same performance', () => {
  const off = (o = {}) => ev('off', 'Act', { status: 'cancelled', ...o }), said = (by: string, o = {}) => ({ said: 'cancelled' as const, by, at: '2026-12-01T00:00:00Z', ...o })
  const office = (o = {}) => ev('new', 'Act', { source: 'derby_theatre', source_url: 'https://derbytheatre.co.uk/event/act/#90201AKQVRLDCKCRTGTNG', created_at: '2026-12-10T00:00:00Z', ...o })
  test('equal rank is no proof: Ticketmaster or the same council listing it again is a question', () => {
    for (const source of [null, 'derby_council']) for (const s of [null, said(source ? 'council/derby' : 'ticketmaster')]) {
      const p = plan([off({ source, said: s }), ev('new', 'Act', { source, created_at: '2026-12-10T00:00:00Z' })]); assert.deepEqual(p.folds, []); assert.match(p.questions[0].why, /nothing proves/)
    }
  })
  test('a resale or tourism copy beside a cancelled show proves nothing and asks nothing', () => { for (const source of ['stubhub', 'gigsberg', 'derby_council']) { const p = plan([off(), ev('new', 'Act', { source })]); assert.deepEqual([p.folds, p.questions], [[], []], source) } })
  test('proof: the box office\'s own system lists it after the cancellation it, or a lower source, made', () => {
    for (const by of ['spektrix/derby_theatre', 'ticketmaster', 'council/derby']) assert.deepEqual(folds([off({ source: 'derby_theatre', source_url: 'https://x.example/#1', said: said(by) }), office()]), ['off>new'], by)
  })
  test('not when it was there before the cancellation, when nobody recorded who cancelled, or when a person did', () => {
    const was = { source: 'derby_theatre', source_url: 'https://x.example/#1' }
    assert.deepEqual(folds([off({ ...was, said: said('spektrix/derby_theatre') }), office({ created_at: '2026-11-01T00:00:00Z' })]), [])
    assert.deepEqual(folds([off(was), office()]), []); assert.deepEqual(folds([off({ ...was, said: said('spektrix/derby_theatre', { confirms: true }) }), office()]), [])
    assert.deepEqual(folds([off({ ...was, said: said('person/chris') }), office()]), [])
  })
})
