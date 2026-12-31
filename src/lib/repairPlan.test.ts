// The read-only repair plan: finds the faults it is meant to find, and asks rather than guesses.
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { planDuplicates, planHidden, planMerges, planOffers, planStatuses, type SnapEvent, type SnapOffer } from './repairPlan.ts'
import { londonToUtcIso } from './feedImportRules.ts'

let n = 0
const ev = (title: string, day: string, time: string | null, venue: string, city: string, o: Partial<SnapEvent> = {}): SnapEvent => { const id = `e${++n}`; return { id, title, slug: id, source: null, source_url: null, ticketmaster_id: `TM${id}`, status: 'upcoming', start_date: londonToUtcIso(day, time), merged_into: null, is_addon: false, venue: { name: venue, city }, goneFromTicketmaster: false, ...o } }
const offer = (name: string, day: string, time: string | null, venue: string, city: string, eventId: string | null, o: Partial<SnapOffer> = {}): SnapOffer => ({ provider: 'see_tickets', id: `o${++n}`, name, start: londonToUtcIso(day, time), venue: { name: venue, city }, act: null, url: 'u', eventId, state: eventId ? 'auto_matched' : 'no_match', ...o })
const list = (r: Array<{ kind: string; event?: string; offer?: string; into?: string }>) => r.map(x => [x.kind, x.offer ?? x.event, x.into])

describe('seller rows on the wrong performance', () => {
  const P = ['London Palladium', 'London'] as const, sh = { provider: 'stubhub' as const }
  const stub = (id: string) => ({ source: 'stubhub', ticketmaster_id: null, source_url: `https://www.stubhub.co.uk/x/event/${id}/` })
  test('Cinderella: the evening sitting on the matinee page is a missing session; an unmatched one too', () => {
    const mat = ev('Cinderella Pantomime London', '2027-01-08', '14:30', ...P, stub('1'))
    const o1 = offer('Cinderella Pantomime London', '2027-01-08', '14:30', ...P, mat.id, sh), o2 = offer('Cinderella Pantomime London', '2027-01-08', '19:30', ...P, mat.id, sh), o3 = offer('Cinderella Pantomime London', '2027-01-07', '19:30', ...P, null, sh)
    assert.deepEqual(list(planOffers([o1, o2, o3], [mat])), [['add-session', o2.id, undefined], ['add-session', o3.id, undefined]])
  })
  test('See Tickets matinee: moved to the matinee page when we have one', () => {
    const m = ev('Rob Auton: JUPITER - Matinée', '2027-03-21', '15:30', 'The Crescent', 'York'), e = ev('Rob Auton: JUPITER', '2027-03-21', '19:00', 'The Crescent', 'York')
    const o = offer('ROB AUTON: JUPITER - Matinée', '2027-03-21', '15:30', 'The Crescent', 'York', e.id)
    assert.deepEqual(list(planOffers([o], [m, e])), [['move-offer', o.id, m.id]])
  })
  test('one seller, one time, far from ours: a question', () => {
    const e = ev('McFly', '2027-07-25', '19:00', 'Ludlow Castle', 'Ludlow'), o = offer('McFly', '2027-07-25', '17:00', 'Ludlow Castle', 'Ludlow', e.id)
    assert.deepEqual(planOffers([o], [e]).map(r => r.kind), ['review'])
  })
  test('a match that moved, and a venue named differently, are never a second page', () => {
    const m = ev('Arsenal FC vs Brentford FC', '2027-01-05', '19:30', 'Emirates Stadium', 'London'), g = ev('The Goudies', '2027-04-16', '19:30', 'Goudhurst Hall', 'Cardiff')
    const r = planOffers([offer('Arsenal vs Brentford', '2027-01-06', '20:00', 'Emirates Stadium', 'London', m.id), offer('The Goudies', '2027-04-16', '19:30', 'The Gate', 'Cardiff', null)], [m, g])
    assert.deepEqual(r.map(x => x.kind), ['review', 'review'])
  })
  test('a link that is right is left alone', () => { const e = ev('Peter Doherty - UK Tour', '2027-02-08', '19:00', 'Wylam Brewery', 'Newcastle'); assert.deepEqual(planOffers([offer('Peter Doherty', '2027-02-08', '19:30', 'Wylam Brewery', 'Newcastle', e.id)], [e]), []) })
})

describe('merges', () => {
  test('Queen into Adele is undone; a show on another day is a question; festival days stay folded', () => {
    const V = ['St Machar\'s Cathedral', 'Aberdeen'] as const
    const adele = ev('Candlelight: A Tribute to Adele', '2027-02-12', '18:15', ...V), queen = ev('Candlelight: A Tribute to Queen', '2027-01-09', '18:15', ...V, { merged_into: adele.id })
    const day1 = ev('Royal Ascot 2027 - Day 1', '2027-06-15', '10:30', 'Ascot Racecourse', 'Ascot'), day2 = ev('Royal Ascot 2027 - Day 2', '2027-06-16', '10:30', 'Ascot Racecourse', 'Ascot', { merged_into: day1.id })
    const now = ev('Cat Clyde', '2027-11-14', '19:30', 'Hall', 'Leeds'), old = ev('Cat Clyde', '2027-01-26', '19:30', 'Hall', 'Leeds', { merged_into: now.id })
    assert.deepEqual(list(planMerges([adele, queen, day1, day2, now, old])), [['unmerge', queen.id, adele.id], ['review', old.id, now.id]])
  })
  test('Twist Museum: a standard ticket folded into a peak one is undone', () => {
    const peak = ev('Twist Museum PEAK', '2027-04-26', '10:00', 'Twist Museum', 'London'), std = ev('Twist Museum STANDARD', '2027-04-26', '10:00', 'Twist Museum', 'London', { merged_into: peak.id })
    assert.deepEqual(list(planMerges([peak, std])), [['unmerge', std.id, peak.id]])
  })
  test('one performance listed twice: the tourism copy goes into the seller\'s; two titles are a question; two entry kinds are nothing', () => {
    const tm = ev('Loreen: The Wildfire Tour', '2027-05-13', '19:00', 'O2 Forum', 'London'), co = ev('Loreen - the Wildfire Tour', '2027-05-13', '19:00', 'O2 Forum', 'London', { source: 'london_council', ticketmaster_id: null, source_url: 'https://c.example/l' })
    const jb = ev('John Bishop - Let\'s Go Round Again', '2027-04-30', '19:30', 'OVO Hydro', 'Glasgow'), jc = ev('John Bishop: Back At It', '2027-04-30', '19:30', 'OVO Hydro', 'Glasgow', { source: 'glasgow_council', ticketmaster_id: null, source_url: 'https://c.example/j' })
    const tw = ['PEAK', 'STANDARD'].map(k => ev(`Twist Museum ${k}`, '2027-04-26', '10:00', 'Twist Museum', 'London'))
    const r = planDuplicates([tm, co, jb, jc, ...tw])
    assert.deepEqual(list(r).filter(x => x[0] === 'merge'), [['merge', co.id, tm.id]])
    assert.ok(!r.some(x => tw.some(t => t.id === x.event)))
  })
})

test('Wales v England Women at 14:45 and 16:45 is put to a person', () => {
  const V = ['Principality Stadium', 'Cardiff'] as const
  const a = ev('Guinness Women\'s Six Nations: Wales V England', '2027-04-10', '14:45', ...V), b = ev('Guinness Women\'s Six Nations Rugby | Wales v England', '2027-04-10', '16:45', ...V, { source: 'cardiff_council', ticketmaster_id: null, source_url: 'https://c.example/w' })
  const r = planDuplicates([a, b]); assert.deepEqual(r.map(x => x.kind), ['review']); assert.match(r[0].why, /played once/)
})

test('statuses: vanished pages are unlisted, a live tourism copy of a cancelled show goes, a stated cancellation stays', () => {
  const V = ['Bradford Live', 'Bradford'] as const, co = (o: Partial<SnapEvent> = {}) => ({ source: 'bradford_council', ticketmaster_id: null, source_url: `https://c.example/${++n}`, ...o })
  const gone = ev('YONEX Badminton', '2027-03-03', '10:00', 'Arena', 'Birmingham', { source: 'birmingham_council', ticketmaster_id: null, source_url: 'https://c.example/y', status: 'cancelled' })
  const off = ev('Trainspotting the Musical', '2027-02-13', '19:30', ...V, { status: 'cancelled' }), copy = ev('Trainspotting the Musical', '2027-02-13', '19:30', ...V, co()), next = ev('Trainspotting the Musical', '2027-02-11', '19:30', ...V, co())
  const said = ev('CANCELLED - Sade Night', '2027-02-26', '19:00', ...V, co({ status: 'cancelled' }))
  assert.deepEqual(list(planStatuses([gone, off, copy, next, said], [])), [['unlist-not-cancel', gone.id, undefined], ['cancel', copy.id, off.id], ['review', next.id, undefined]])
})
test('the 25 hidden shows: a live page grouped under a merged or hidden one is shown again; one grouped under a live page is not', () => {
  const main = ev('Buzzcocks', '2027-05-21', '20:00', 'Papillon', 'Southampton'), old = ev('Buzzcocks', '2027-05-21', '20:00', 'Papillon', 'Southampton', { merged_into: main.id }), hid = ev('Hidden', '2027-05-21', '20:00', 'X', 'Y'), b = ev('Lumi', '2027-03-08', '19:00', 'SWG3', 'Glasgow'), fine = ev('Lumi', '2027-03-08', '19:00', 'SWG3', 'Glasgow'), deliberately = ev('Tour of X', '2027-03-08', '19:00', 'X', 'Y')
  const m = (e: SnapEvent, c: SnapEvent) => ({ id: e.id, canonical_id: c.id, is_canonical: e === c })
  const r = planHidden([main, old, hid, b, fine, deliberately], [m(main, old), m(b, hid), m(fine, main), m(deliberately, hid)], new Set([hid.id, deliberately.id]))
  assert.deepEqual(list(r), [['show-again', main.id, old.id], ['show-again', b.id, hid.id]])
})
