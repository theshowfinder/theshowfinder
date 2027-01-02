// The read-only repair plan: finds the faults it is meant to find, and asks rather than guesses.
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { mayApply, planDuplicates, planHidden, planMerges, planOffers, planStatuses, settle, undoOf, type SnapEvent, type SnapOffer } from './repairPlan.ts'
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

test('stored cancellations are candidates to check with the source, never decisions; a stated one stays', () => {
  const V = ['Bradford Live', 'Bradford'] as const, co = (o: Partial<SnapEvent> = {}) => ({ source: 'bradford_council', ticketmaster_id: null, source_url: `https://c.example/${++n}`, ...o })
  const gone = ev('YONEX Badminton', '2027-03-03', '10:00', 'Arena', 'Birmingham', { source: 'birmingham_council', ticketmaster_id: null, source_url: 'https://c.example/y', status: 'cancelled' })
  const off = ev('Trainspotting the Musical', '2027-02-13', '19:30', ...V, { status: 'cancelled' }), copy = ev('Trainspotting the Musical', '2027-02-13', '19:30', ...V, co()), next = ev('Trainspotting the Musical', '2027-02-11', '19:30', ...V, co())
  const said = ev('CANCELLED - Sade Night', '2027-02-26', '19:00', ...V, co({ status: 'cancelled' }))
  assert.deepEqual(list(planStatuses([gone, off, copy, next, said], [])), [['check-cancellation', gone.id, undefined], ['check-cancellation', copy.id, off.id], ['review', next.id, undefined]])
})
test('the 25 hidden shows: a live page grouped under a merged or hidden one is shown again; one grouped under a live page is not', () => {
  const main = ev('Buzzcocks', '2027-05-21', '20:00', 'Papillon', 'Southampton'), old = ev('Buzzcocks', '2027-05-21', '20:00', 'Papillon', 'Southampton', { merged_into: main.id }), hid = ev('Hidden', '2027-05-21', '20:00', 'X', 'Y'), b = ev('Lumi', '2027-03-08', '19:00', 'SWG3', 'Glasgow'), fine = ev('Lumi', '2027-03-08', '19:00', 'SWG3', 'Glasgow'), deliberately = ev('Tour of X', '2027-03-08', '19:00', 'X', 'Y')
  const m = (e: SnapEvent, c: SnapEvent) => ({ id: e.id, canonical_id: c.id, is_canonical: e === c })
  const r = planHidden([main, old, hid, b, fine, deliberately], [m(main, old), m(b, hid), m(fine, main), m(deliberately, hid)], new Set([hid.id, deliberately.id]))
  assert.deepEqual(list(r), [['show-again', main.id, old.id], ['show-again', b.id, hid.id]])
})

describe('CSV review, 31 Dec: what the planner must not propose', () => {
  const L = ['Liquid Room', 'Edinburgh'] as const
  test('Thy Art Is Murder: a performance we hold as cancelled, postponed, gone or hidden is not added from a resale feed', () => {
    const o = offer('Thy Art Is Murder', '2027-02-18', '18:30', ...L, null, { provider: 'gigsberg', id: '311238' })
    for (const state of [{ status: 'cancelled' }, { status: 'cancelled', goneFromTicketmaster: true }, { status: 'postponed' }, {}]) {
      const e = ev('Thy Art Is Murder', '2027-02-18', '18:30', ...L, state), r = planOffers([o], [e], new Set('status' in state ? [] : [e.id]))
      assert.deepEqual(list(r), [['review', '311238', e.id]]); assert.match(r[0].why, /do not add/)
    }
    const live = ev('Thy Art Is Murder', '2027-02-18', '18:30', ...L), off = ev('Thy Art Is Murder', '2027-02-18', '18:30', ...L, { status: 'cancelled' })
    assert.deepEqual(list(planOffers([o], [off, live])), [['attach-offer', '311238', live.id]], 'a live page for it comes first')
  })
  test('Ronan Keating\'s bus is left folded into the show; transport and parking are never a session', () => {
    const W = ['Westonbirt Arboretum', 'Tetbury'] as const, show = ev('Ronan Keating & Blue - Westonbirt Arboretum', '2027-06-24', '18:00', ...W), bus = ev('Ronan Keating & Blue - Westonbirt Arboretum - Bus', '2027-06-24', '16:00', ...W, { merged_into: show.id })
    assert.deepEqual(planMerges([show, bus]), [])
    assert.deepEqual(planOffers(['Oasis - Coach Travel', 'Happy Bus Coach: Oasis', 'Oasis (Car Parking)', 'Rock Oyster 2027 - Shuttle Buses'].map(n => offer(n, '2027-08-01', '12:00', 'Park', 'Ludlow', null)), []), [])
  })
  test('Art History\'s Funniest Bits: three pages, one question, no page told to go two ways', () => {
    const H = ['HOME Manchester', 'Manchester'] as const, home = (n: string) => ({ source: 'home_manchester', ticketmaster_id: null, source_url: `https://tickets.homemcr.org/x?EventInstanceId=${n}` })
    const a = ev('Art History\'s Funniest Bits', '2027-02-27', '19:01', ...H, home('2027006')), b = ev('Art History\'s Funniest Bits', '2027-02-27', '19:00', ...H, home('2121401')), c = ev('Art History\'s Funniest Bits', '2027-02-27', null, ...H, { source: 'manchester_council', ticketmaster_id: null, source_url: 'https://v.example/a' })
    for (const order of [[a, b, c], [c, b, a], [b, c, a]]) {
      const r = planDuplicates(order); assert.deepEqual(new Set(r.map(x => x.kind)), new Set(['review'])); assert.equal(new Set(r.map(x => x.group)).size, 1); assert.equal(new Set(r.map(x => x.event)).size, r.length, 'each page is asked about once')
    }
  })
  test('three copies that agree are joined to one page, whatever their order', () => {
    const V = ['Hall', 'Leeds'] as const, tm = ev('Bowie Live', '2027-07-17', '19:30', ...V), co = (n: number) => ev('Bowie Live', '2027-07-17', '19:30', ...V, { source: `leeds${n}_council`, ticketmaster_id: null, source_url: `https://c${n}.example/x` }), x = co(1), y = co(2)
    for (const order of [[tm, x, y], [y, x, tm]]) assert.deepEqual(list(planDuplicates(order)).sort(), [['merge', x.id, tm.id], ['merge', y.id, tm.id]].sort())
  })
  test('one seller\'s two ids for one performance are one new page and a second offer; other sellers of it too', () => {
    const B = ['Bush Hall', 'London'] as const, v = (id: string, o: Partial<SnapOffer> = {}) => offer('The Vaselines', '2027-02-27', '19:30', ...B, null, { id, ...o })
    const r = planOffers([v('45130254596'), v('45130254589'), v('g1', { provider: 'gigsberg' })], [])
    assert.deepEqual(r.map(x => [x.kind, x.offer]), [['add-session', '45130254589'], ['second-offer', '45130254596'], ['second-offer', 'g1']]); assert.equal(new Set(r.map(x => x.group)).size, 1)
    assert.deepEqual(planOffers([v('1'), offer('The Vaselines', '2027-02-27', '14:30', ...B, null, { id: '2' })], []).map(x => x.kind), ['add-session', 'add-session'], 'a matinee is its own page')
  })
  test('a missing or doubtful start is a question, never a start', () => {
    const at = (t: string | null, o: Partial<SnapOffer> = {}) => planOffers([offer('The Intersphere', '2027-03-18', t, 'The Black Heart', 'London', null, o)], [])[0]
    for (const t of [null, '00:00', '23:59']) assert.match(at(t).why, /gives no start time/)
    assert.equal(at('23:00').kind, 'review'); assert.equal(at('23:00', { lateTimeBacked: true }).kind, 'add-session'); assert.equal(at('21:00').kind, 'add-session')
  })
  test('joining an untimed copy keeps the start already on the page; a timed copy of an untimed, higher page is a question', () => {
    const V = ['Hyde Park Book Club', 'Leeds'] as const, st = { source: 'see_tickets', ticketmaster_id: null, source_url: 'https://s.example/1' }, co = { source: 'leeds_council', ticketmaster_id: null, source_url: 'https://c.example/1' }
    const show = ev('Punch', '2027-01-25', '19:30', ...V), copy = ev('Punch', '2027-01-25', null, ...V, co), r = planDuplicates([show, copy])
    assert.deepEqual(list(r), [['merge', copy.id, show.id]]); assert.match(r[0].why, /already says 19:30/)
    assert.deepEqual(planDuplicates([ev('Professor Elemental', '2027-04-10', null, ...V), ev('Professor Elemental', '2027-04-10', '12:05', ...V, st)]).map(x => x.kind), ['review'])
  })
  test('Dragged to the Musicals: when the seller lists two performances that day, an untimed copy is a question', () => {
    const H = ['HOME Manchester', 'Manchester'] as const, page = ev('Dragged to the Musicals', '2027-04-21', '19:30', ...H, { source: 'home_manchester', ticketmaster_id: null, source_url: 'https://h.example/x?EventInstanceId=1' }), copy = ev('Dragged to the Musicals', '2027-04-21', null, ...H, { source: 'manchester_council', ticketmaster_id: null, source_url: 'https://v.example/b' })
    const run = (starts: string[]) => planDuplicates([page, copy], new Map([[page.id, starts]]))[0]
    assert.equal(run(['18:00', '19:30']).kind, 'review'); assert.equal(run([]).kind, 'review'); assert.equal(run(['20:00']).kind, 'review')
    assert.equal(run(['19:30']).kind, 'merge'); assert.match(run(['19:30']).why, /seller confirms/)
  })
  test('a club\'s other nights back up 11pm; one seller\'s two starts half an hour apart are one question', () => {
    const at = (n: string, t: string, id: string, x: Partial<SnapOffer> = {}) => offer(n, '2027-11-14', t, 'EGG LDN', 'London', null, { id, ...x })
    assert.deepEqual(planOffers([at('Techno Night', '23:00', '1', { lateTimeBacked: true }), at('Garage Classics', '23:00', '2')], []).map(x => x.kind), ['add-session', 'add-session'])
    assert.deepEqual(planOffers([at('Cat Clyde', '20:00', '1'), at('Cat Clyde', '19:30', '2')], []).map(x => x.kind).sort(), ['add-session', 'review'])
  })
  test('repairs that contradict each other become questions', () => {
    const m = (event: string, into: string) => ({ kind: 'merge' as const, source: 'council', event, into, why: 'w', text: 't' })
    assert.deepEqual(settle([m('a', 'b'), m('a', 'c')]).map(x => x.kind), ['merge', 'review'])
    assert.deepEqual(settle([m('a', 'b'), m('b', 'c')]).map(x => x.kind), ['review', 'merge'])
    assert.deepEqual(settle([{ kind: 'attach-offer', source: 'stubhub', offer: '1', into: 'a', why: 'w', text: 't' }, m('a', 'b')]).map(x => x.kind), ['review', 'merge'])
  })
})

test('a repair may be done only if approved, with the rows unchanged and the source asked again today; and it can be undone', () => {
  const row = { id: 'a', status: 'cancelled', start_date: '2027-05-11T18:30:00Z', merged_into: null, slug: 'sister-act', hidden: false }, main = { ...row, id: 'b', status: 'upcoming', slug: 'b' }, at = '2026-12-31T12:00:00Z'
  const r = { kind: 'merge' as const, source: 'council', event: 'a', into: 'b', why: '', text: '' }, ctx = { approvedBy: 'chris', then: [row, main], now: [{ ...row, start_date: '2027-05-11T18:30:00+00:00' }, main], evidence: [{ offerOrEvent: 'a', says: 'live' as const, by: 'spektrix/derby_theatre', at: '2026-12-31T09:00:00Z' }], at }
  assert.deepEqual(mayApply(r, ctx), { ok: true })
  const no = (c: object, repair: Parameters<typeof mayApply>[0] = r) => { const x = mayApply(repair, { ...ctx, ...c }); assert.equal(x.ok, false); return x.ok ? '' : x.why }
  assert.match(no({ approvedBy: null }), /not approved/); assert.match(no({ now: [{ ...row, status: 'upcoming' }, main] }), /changed since \(status\)/); assert.match(no({ now: [main] }), /gone/)
  assert.match(no({ evidence: [] }), /not been asked/); assert.match(no({ evidence: [{ ...ctx.evidence[0], at: '2026-12-29T09:00:00Z' }] }), /too long ago/)
  for (const says of ['cancelled', 'gone', 'unread'] as const) assert.match(no({ evidence: [{ ...ctx.evidence[0], says }] }), new RegExp(says))
  assert.match(no({}, { ...r, kind: 'review' }), /a question/)
  assert.deepEqual(undoOf([row]), [{ id: 'a', set: { status: 'cancelled', start_date: row.start_date, merged_into: null }, hidden: false }])
})

test('one seller\'s two ids are a question when they start together, and none when one is all-day entry', () => {
  const T = ['Twist Museum', 'London'] as const
  assert.deepEqual(planDuplicates([ev('Twist Museum PEAK', '2027-03-12', null, ...T), ev('Twist Museum PEAK', '2027-03-12', '10:00', ...T)]), [])
  assert.deepEqual(planDuplicates([ev('Leon Bridges', '2027-06-23', '18:00', ...T), ev('Leon Bridges Presents: The Happiness Anytime Tour', '2027-06-23', '18:00', ...T)]).map(x => x.kind), ['review'])
})

test("Hear'Say & Liberty X: the four resale copies still on sale are found, and only those", () => {
  const T = "Hear'say & Liberty X - Popstars: the Originals", off = { status: 'cancelled' }, sh = (id: string) => ({ source: 'stubhub', ticketmaster_id: null, source_url: `https://www.stubhub.co.uk/x/event/${id}/`, status: 'on_sale' })
  const dates = [['2027-04-25', '18:30', 'The Brighton Centre', 'Brighton', 'The Brighton Centre'], ['2027-04-28', '18:30', 'Utilita Arena Cardiff', 'Cardiff', 'Utilita Arena Cardiff'], ['2027-05-05', '18:30', 'OVO Hydro', 'Glasgow', 'OVO Hydro Arena Glasgow'], ['2027-05-07', '18:00', 'The O2', 'London', 'The O2 Arena']] as const
  const tm = dates.map(([d, t, v, c]) => ev(T, d, t, v, c, off)), copies = dates.map(([d, t, , c, v], i) => ev("Hear'Say & Liberty X", d, t, v, c, sh(`${i}`)))
  const r = planStatuses([...tm, ...copies], [])
  assert.deepEqual(list(r), copies.map((c, i) => ['take-off', c.id, tm[i].id]))
  // It is still only a proposal: a person approves it and Ticketmaster has to say "cancelled" again that day.
  const s = (e: SnapEvent) => ({ id: e.id, status: e.status, start_date: e.start_date, merged_into: null, slug: e.slug, hidden: false }), rows = [s(copies[2]), s(tm[2])], at = '2027-01-01T12:00:00Z'
  const may = (says: 'live' | 'cancelled') => mayApply(r[2], { approvedBy: 'chris', then: rows, now: rows, evidence: [{ offerOrEvent: copies[2].id, says, by: 'ticketmaster', at }], at }).ok
  assert.deepEqual([may('live'), may('cancelled')], [false, true])

  const [d, t, v, c] = dates[0]
  assert.deepEqual(planStatuses([ev(T, d, t, v, c, { ...off, goneFromTicketmaster: true }), copies[0]], []).filter(x => x.kind === 'take-off'), [], 'vanished is not cancelled')
  assert.deepEqual(planStatuses([tm[0], ev(T, d, t, v, c), copies[0]], []).filter(x => x.kind === 'take-off'), [], 'relisted under a new id: it is on')
  const pack = ev(`${T} - Venue Premium Tickets`, '2027-05-04', '18:00', 'Utilita Arena Newcastle', 'Newcastle'), show = ev(T, '2027-05-04', '18:00', 'Utilita Arena Newcastle', 'Newcastle', off)
const [r1, ...more] = planStatuses([pack, show], [])
  assert.deepEqual([r1.kind, r1.event, r1.into, more.length], ['cancel-package', pack.id, show.id, 0], 'Newcastle: the premium tickets were still on sale')
  assert.match(r1.why, /whole tour was called off on 2026-11-24 \(https:/)
  // Still only a proposal. Its own listing says it is on, so the show it belongs to is what has to say cancelled again.
  const both = [s(pack), s(show)], ask = (who: string, says: 'live' | 'cancelled', approvedBy: string | null = 'chris') => mayApply(r1, { approvedBy, then: both, now: both, evidence: [{ offerOrEvent: who, says, by: 'ticketmaster', at }], at }).ok
  assert.deepEqual([ask(show.id, 'cancelled'), ask(show.id, 'live'), ask(pack.id, 'cancelled'), ask(show.id, 'cancelled', null)], [true, false, false, false])
  assert.deepEqual(planStatuses([pack, { ...show, status: 'upcoming' }], []), [], 'the show itself is on: nothing to say')
  // Premium tickets in general: a question at most, whoever cancelled.
  const other = ev('Some Band - Venue Premium Tickets', '2027-05-04', '18:00', 'Utilita Arena Newcastle', 'Newcastle'), gone = ev('Some Band', '2027-05-04', '18:00', 'Utilita Arena Newcastle', 'Newcastle', off)
  assert.deepEqual(list(planStatuses([other, gone], [])), [['review', other.id, gone.id]])
})
