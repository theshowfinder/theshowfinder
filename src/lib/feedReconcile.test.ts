// Every feed through one planner: update not duplicate, same result when repeated or resumed, absence is not cancellation.
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { applyChanges, reconcileFeed, type FeedRead, type FeedRow, type HeldPerformance } from './feedReconcile.ts'
import { refKey, type Provider } from './performanceIdentity.ts'
import { londonToUtcIso } from './feedImportRules.ts'

const row = (provider: Provider, id: string, title: string, day: string, time: string | null, venue = 'London Palladium', city = 'London', o: Partial<FeedRow> = {}): FeedRow => ({ ref: { provider, id }, url: `https://${provider}.example/${id}`, title, start: londonToUtcIso(day, time), venue: { name: venue, city }, ...o })
const page = (r: FeedRow, o: Partial<HeldPerformance> = {}): HeldPerformance => ({ ...r, id: `page:${refKey(r.ref)}`, offers: [{ ref: r.ref, url: r.url }], status: 'live', claims: [{ source: r.ref.provider, said: 'live', at: '2026-12-01' }], ...o })
const feed = (rows: FeedRow[], complete = true): FeedRead => ({ rows, complete })
const kinds = (p: ReturnType<typeof reconcileFeed>) => p.changes.map(c => c.kind)
const look = (h: HeldPerformance[]) => h.map(x => ({ id: x.id, title: x.title, start: x.start, status: x.status, offers: x.offers.map(o => `${refKey(o.ref)} ${o.url}`).sort() })).sort((a, b) => a.id.localeCompare(b.id))

const T = 'Cinderella Pantomime London'
const sessions: Array<[string, string]> = [['2026-12-31', '13:00'], ['2026-12-31', '17:30'], ['2027-01-02', '14:30'], ['2027-01-02', '19:30'], ['2027-01-03', '13:00'], ['2027-01-03', '17:30'], ['2027-01-05', '19:30'], ['2027-01-06', '14:30'], ['2027-01-06', '19:30'], ['2027-01-07', '14:30'], ['2027-01-07', '19:30'], ['2027-01-08', '14:30'], ['2027-01-08', '19:30'], ['2027-01-09', '14:30'], ['2027-01-09', '19:30'], ['2027-01-10', '13:00'], ['2027-01-10', '17:30']]
const cinderella = sessions.map(([d, t], i) => row('stubhub', `90${i}`, T, d, t))

describe('Cinderella, London Palladium', () => {
  test('all 17 sessions get a page of their own, though another theatre plays Cinderella that week', () => {
    const richmond = page(row('ticketmaster', 'R1', 'Cinderella', '2027-01-02', '14:30', 'Richmond Theatre'))
    const p = reconcileFeed('stubhub', feed(cinderella), [richmond])
    assert.deepEqual(new Set(kinds(p)), new Set(['create'])); assert.equal(p.changes.length, 17)
  })
  test('with the matinees held, only the missing evenings are added and no evening lands on a matinee', () => {
    const held = [cinderella[2], cinderella[7], cinderella[11]].map(r => page(r))
    const after = applyChanges(held, reconcileFeed('stubhub', feed(cinderella), held).changes, '2026-12-31')
    assert.equal(after.length, 17)
    for (const h of after) assert.equal(h.offers.length, 1)
  })
})

describe('repeated, reordered and interrupted imports', () => {
  // A mixed run: updates, attachments, new sessions, a cancellation, a dropped row and a question.
  const tm = (id: string, t: string, d: string, time: string | null, v: string, c: string) => page(row('ticketmaster', id, t, d, time, v, c))
  const cat = row('see_tickets', 'cat1', 'CATHY', '2027-03-20', '14:00', 'Citizens Theatre', 'Glasgow')
  const held = [
    tm('T1', 'Frank Turner', '2027-11-02', '19:00', 'O2 Guildhall Southampton', 'Southampton'),
    tm('T2', 'Tom Speight', '2027-03-20', '20:00', 'The Folklore Rooms', 'Brighton'),
    page(cat), page(row('see_tickets', 'gone', 'Old Show', '2027-02-02', '19:30', 'Bush Hall')), page(row('see_tickets', 'off', 'Sade Night', '2027-02-26', '19:00', 'Quarters', 'Glasgow')),
    tm('T3', 'Nickelback', '2027-05-28', '17:30', 'Utilita Arena Birmingham', 'Birmingham'),
  ]
  const rows = [
    { ...cat, title: 'Cathy', url: 'https://see_tickets.example/cat-new' },
    row('see_tickets', 'cat2', 'CATHY', '2027-03-20', '17:00', 'Citizens Theatre', 'Glasgow'),
    row('see_tickets', 'ft', 'Frank Turner & The Sleeping Souls', '2027-11-02', '19:00', 'O2 Guildhall Southampton', 'Southampton'),
    row('see_tickets', 'ts-m', 'Tom Speight Matinee', '2027-03-20', '16:00', 'The Folklore Rooms', 'Brighton'),
    row('see_tickets', 'ts-e', 'Tom Speight', '2027-03-20', '19:30', 'The Folklore Rooms', 'Brighton'),
    row('see_tickets', 'off', 'Sade Night', '2027-02-26', '19:00', 'Quarters', 'Glasgow', { cancelled: true }),
    row('see_tickets', 'nb', 'Nickelback', '2027-05-28', '19:30', 'Utilita Arena Birmingham', 'Birmingham'),
  ]
  const run = (h: HeldPerformance[], r = rows, upTo?: number) => { const p = reconcileFeed('see_tickets', feed(r), h); return applyChanges(h, p.changes.slice(0, upTo), '2026-12-31') }
  const done = run(held)

  test('the run does what it should', () => {
    const by = (id: string) => done.find(h => h.offers.some(o => o.ref.id === id))
    assert.equal(done.length, held.length + 2, 'two sessions were missing: Cathy 17:00 and the Tom Speight matinee')
    assert.equal(by('ts-m')!.id, 'new:see_tickets:ts-m'); assert.equal(by('ts-e')!.id, 'page:ticketmaster:T2'); assert.equal(by('ft')!.id, 'page:ticketmaster:T1')
    assert.equal(by('cat1')!.title, 'Cathy'); assert.equal(by('off')!.status, 'cancelled'); assert.equal(by('gone')!.status, 'unlisted')
    assert.equal(by('nb'), undefined, '17:30 or 19:30 is a question for a person')
  })
  test('a second run changes nothing', () => {
    const p = reconcileFeed('see_tickets', feed(rows), done)
    assert.deepEqual(p.changes.filter(c => c.kind !== 'review'), [])
    assert.deepEqual(look(run(done)), look(done))
  })
  test('the order of the feed does not matter, nor a row sent twice', () => {
    assert.deepEqual(look(run(held, [...rows].reverse())), look(done))
    const p = reconcileFeed('see_tickets', feed([...rows, rows[2]]), held)
    assert.equal(p.problems.length, 1); assert.deepEqual(look(applyChanges(held, p.changes, '2026-12-31')), look(done))
  })
  test('stopped after any write and run again, it ends in the same place', () => {
    const total = reconcileFeed('see_tickets', feed(rows), held).changes.length
    for (let i = 0; i <= total; i++) assert.deepEqual(look(run(run(held, rows, i))), look(done), `stopped after ${i} of ${total}`)
  })
  test('every seller link held before is still held after', () => {
    const before = held.flatMap(h => h.offers.map(o => refKey(o.ref))), after = new Set(done.flatMap(h => h.offers.map(o => refKey(o.ref))))
    assert.deepEqual(before.filter(k => !after.has(k)), [])
  })
})

describe('absence is not cancellation', () => {
  const many = Array.from({ length: 40 }, (_, i) => row('see_tickets', `s${i}`, `Act ${i}`, '2027-05-01', '19:30', `Hall ${i}`))
  test('a read that stopped half-way says nothing about the rest', () => {
    const p = reconcileFeed('see_tickets', feed(many.slice(0, 35), false), many.map(r => page(r)))
    assert.deepEqual(p.changes, []); assert.match(p.problems[0], /not read to the end/)
  })
  test('a "complete" feed that lost a third of its rows is treated as broken', () => {
    const p = reconcileFeed('see_tickets', feed(many.slice(0, 20)), many.map(r => page(r)))
    assert.deepEqual(p.changes, []); assert.match(p.problems[0], /treated as broken/)
  })
  test('an empty feed changes nothing', () => assert.deepEqual(reconcileFeed('see_tickets', feed([]), many.map(r => page(r))).changes, []))
  test('gone from one seller, still sold by another: stays live; back in the feed: listed again', () => {
    const h = page(row('see_tickets', 's1', 'Act', '2027-05-01', '19:30')); h.offers.push({ ref: { provider: 'stubhub', id: 'x' }, url: 'u' }); h.claims!.push({ source: 'stubhub', said: 'live', at: '2026-12-01' })
    assert.equal(applyChanges([h], reconcileFeed('see_tickets', feed([]), [h]).changes, '2026-12-31')[0].status, 'live')
    const alone = page(row('see_tickets', 's1', 'Act', '2027-05-01', '19:30'))
    const off = applyChanges([alone], reconcileFeed('see_tickets', feed([]), [alone]).changes, '2026-12-31')
    assert.equal(off[0].status, 'unlisted')
    assert.equal(applyChanges(off, reconcileFeed('see_tickets', feed([row('see_tickets', 's1', 'Act', '2027-05-01', '19:30')]), off).changes, '2027-01-01')[0].status, 'live')
  })
})

describe('a cancellation holds', () => {
  const [day, v, c] = ['2027-02-13', 'Bradford Live', 'Bradford'] as const
  const tm = row('ticketmaster', 'TS', 'Trainspotting the Musical', day, '19:30', v, c)
  const held = applyChanges([page(tm)], reconcileFeed('ticketmaster', feed([{ ...tm, cancelled: true }]), [page(tm)]).changes, '2026-12-20')
  test('Trainspotting: a later tourism or resale row neither revives it nor makes a second page', () => {
    assert.equal(held[0].status, 'cancelled')
    for (const p of ['council', 'stubhub', 'gigsberg'] as Provider[]) {
      const plan = reconcileFeed(p, feed([row(p, 'x', 'Trainspotting the Musical', day, '19:30', v, c)]), held)
      assert.deepEqual(kinds(plan), ['review']); assert.equal(applyChanges(held, plan.changes, '2026-12-31')[0].status, 'cancelled')
    }
  })
  test('nor does the seller dropping it from its feed; the seller listing it again does', () => {
    assert.deepEqual(reconcileFeed('ticketmaster', feed([]), held).changes, [])
    assert.equal(applyChanges(held, reconcileFeed('ticketmaster', feed([tm]), held).changes, '2026-12-31')[0].status, 'live')
  })
})

test('Sister Act, Derby: a new page address updates the 7 rows; none is added or lost', () => {
  const rows = (slug: string) => Array.from({ length: 7 }, (_, i) => row('spektrix', `derby_theatre/90201${i}ABCDEFGHIJKL`, 'Sister Act', `2027-05-${11 + i}`, '19:30', 'Derby Theatre', 'Derby', { url: `https://derbytheatre.co.uk/event/${slug}/#90201${i}ABCDEFGHIJKL` }))
  const held = rows('sisters-360').map(r => page(r)), p = reconcileFeed('spektrix', feed(rows('sister-act')), held)
  assert.deepEqual(kinds(p), Array(7).fill('update'))
  const after = applyChanges(held, p.changes, '2026-12-31')
  assert.deepEqual(after.map(h => [h.id, h.status]), held.map(h => [h.id, 'live'])); assert.ok(after.every(h => h.offers[0].url.includes('/sister-act/')))
})
test('an offer sitting on a performance it does not fit is reported, not moved in silence', () => {
  const h = page(row('ticketmaster', 'M', 'Jack Whitehall', '2027-02-28', '14:00', 'Vaillant Live', 'Derby')); h.offers.push({ ref: { provider: 'gigsberg', id: 'g' }, url: 'https://gigsberg.example/g' })
  const p = reconcileFeed('gigsberg', feed([row('gigsberg', 'g', 'Jack Whitehall', '2027-02-28', '19:00', 'Vaillant Live', 'Derby')]), [h])
  assert.deepEqual(kinds(p), ['review'])
})
test('a match on another day is a question; "Zimmer vs Williams" is a concert with a matinee and an evening', () => {
  const m = page(row('ticketmaster', 'B', 'Brighton & Hove Albion FC vs AFC Bournemouth', '2027-01-05', '19:30', 'AMEX Stadium', 'Brighton'))
  assert.deepEqual(kinds(reconcileFeed('gigsberg', feed([row('gigsberg', 'b', 'Brighton & Hove Albion vs Bournemouth', '2027-01-06', '20:00', 'AMEX Stadium', 'Brighton')]), [m])), ['review'])
  const z = (id: string, time: string) => row('stubhub', id, 'The Music of Zimmer vs Williams', '2027-06-06', time, 'Royal Albert Hall')
  assert.deepEqual(kinds(reconcileFeed('stubhub', feed([z('1', '14:30'), z('2', '19:30')]), [])), ['create', 'create'])
})
test('a link accepted once is not questioned over the hall\'s name', () => {
  const h = page(row('ticketmaster', 'M', 'Charli xcx', '2027-02-19', '18:30', 'The O2', 'Greenwich')); h.offers.push({ ref: { provider: 'stubhub', id: 'g' }, url: 'https://stubhub.example/g' })
  assert.deepEqual(reconcileFeed('stubhub', feed([row('stubhub', 'g', 'Charli xcx London', '2027-02-19', '18:30', 'Millennium Dome')]), [h]).changes, [])
})
