// Every feed through one planner: update not duplicate, same result when repeated or resumed, absence is not cancellation.
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { applyChanges, reconcileFeed as plan, recordRun, type FeedRead, type FeedRow, type HeldPerformance } from './feedReconcile.ts'
import { refKey, type Provider } from './performanceIdentity.ts'
import { londonToUtcIso } from './feedImportRules.ts'

const row = (provider: Provider, id: string, title: string, day: string, time: string | null, venue = 'London Palladium', city = 'London', o: Partial<FeedRow> = {}): FeedRow => ({ ref: { provider, source: provider, id }, url: `https://${provider}.example/${id}`, title, start: londonToUtcIso(day, time), venue: { name: venue, city }, ...o })
const page = (r: FeedRow, o: Partial<HeldPerformance> = {}): HeldPerformance => ({ ...r, id: `page:${refKey(r.ref)}`, offers: [{ ref: r.ref, url: r.url }], status: 'live', claims: [{ source: r.ref.provider, from: refKey(r.ref), said: 'live', since: '2026-12-01', via: 'feed' }], ...o })
const feed = (rows: FeedRow[], failed: FeedRead['failed'] = []): Omit<FeedRead, 'provider' | 'source'> => ({ rows, covers: 'all', failed, via: 'feed' })
const reconcileFeed = (provider: Provider, read: Omit<FeedRead, 'provider' | 'source'>, held: HeldPerformance[], source: string = provider) => plan({ provider, source, ...read }, held)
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
    row('see_tickets', 'ts-e', 'Tom Speight', '2027-03-20', '20:00', 'The Folklore Rooms', 'Brighton'),
    row('see_tickets', 'off', 'Sade Night', '2027-02-26', '19:00', 'Quarters', 'Glasgow', { said: 'cancelled' }),
    row('see_tickets', 'nb', 'Nickelback', '2027-05-28', '19:30', 'Utilita Arena Birmingham', 'Birmingham'),
  ]
  const run = (h: HeldPerformance[], r = rows, upTo?: number) => { const p = reconcileFeed('see_tickets', feed(r), h); return applyChanges(h, p.changes.slice(0, upTo), '2026-12-31') }
  const done = run(held)

  test('the run does what it should', () => {
    const by = (id: string) => done.find(h => h.offers.some(o => o.ref.id === id))
    assert.equal(done.length, held.length + 2, 'two sessions were missing: Cathy 17:00 and the Tom Speight matinee')
    assert.equal(by('ts-m')!.id, 'new:see_tickets/see_tickets:ts-m'); assert.equal(by('ts-e')!.id, 'page:ticketmaster/ticketmaster:T2'); assert.equal(by('ft')!.id, 'page:ticketmaster/ticketmaster:T1')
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
    const p = reconcileFeed('see_tickets', feed(many.slice(0, 35), [{ production: null, why: 'timeout' }]), many.map(r => page(r)))
    assert.deepEqual(p.changes, []); assert.match(p.problems[0], /could not be read/)
  })
  test('a "complete" feed that lost a third of its rows is treated as broken', () => {
    const p = reconcileFeed('see_tickets', feed(many.slice(0, 20)), many.map(r => page(r)))
    assert.deepEqual(p.changes, []); assert.match(p.problems[0], /treated as broken/)
  })
  test('an empty feed changes nothing', () => assert.deepEqual(reconcileFeed('see_tickets', feed([]), many.map(r => page(r))).changes, []))
  test('gone from one seller, still sold by another: stays live; back in the feed: listed again', () => {
    const h = page(row('see_tickets', 's1', 'Act', '2027-05-01', '19:30')); h.offers.push({ ref: { provider: 'stubhub', source: 'stubhub', id: 'x' }, url: 'u' }); h.claims!.push({ source: 'stubhub', from: 'stubhub/stubhub:x', said: 'live', since: '2026-12-01', via: 'feed' })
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
  const held = applyChanges([page(tm)], reconcileFeed('ticketmaster', feed([{ ...tm, said: 'cancelled' }]), [page(tm)]).changes, '2026-12-20')
  test('Trainspotting: a later tourism or resale row neither revives it nor makes a second page', () => {
    assert.equal(held[0].status, 'cancelled')
    for (const p of ['council', 'stubhub', 'gigsberg'] as Provider[]) {
      const plan = reconcileFeed(p, feed([row(p, 'x', 'Trainspotting the Musical', day, '19:30', v, c)]), held)
      assert.deepEqual(kinds(plan), ['review']); assert.equal(applyChanges(held, plan.changes, '2026-12-31')[0].status, 'cancelled')
    }
  })
  test('nor does the seller dropping it, or its feed carrying it again; asking the seller directly does', () => {
    assert.deepEqual(reconcileFeed('ticketmaster', feed([]), held).changes, [])
    const again = reconcileFeed('ticketmaster', feed([tm]), held).changes
    const viaFeed = applyChanges(held, again, '2026-12-31')[0]
    assert.equal(viaFeed.status, 'cancelled'); assert.equal(viaFeed.review, true)
    assert.deepEqual(reconcileFeed('ticketmaster', feed([tm]), [viaFeed]).changes, [], 'and it is not raised again every night')
    assert.equal(applyChanges(held, again, '2026-12-31', 'direct')[0].status, 'live')
  })
})

test('Sister Act, Derby: a new page address updates the 7 rows; none is added or lost', () => {
  const rows = (slug: string) => Array.from({ length: 7 }, (_, i) => row('spektrix', `90201${i}ABCDEFGHIJKL`, 'Sister Act', `2027-05-${11 + i}`, '19:30', 'Derby Theatre', 'Derby', { url: `https://derbytheatre.co.uk/event/${slug}/#90201${i}ABCDEFGHIJKL` }))
  const held = rows('sisters-360').map(r => page(r)), p = reconcileFeed('spektrix', feed(rows('sister-act')), held)
  assert.deepEqual(kinds(p), Array(7).fill('update'))
  const after = applyChanges(held, p.changes, '2026-12-31')
  assert.deepEqual(after.map(h => [h.id, h.status]), held.map(h => [h.id, 'live'])); assert.ok(after.every(h => h.offers[0].url.includes('/sister-act/')))
})
test('an offer sitting on a performance it does not fit is reported, not moved in silence', () => {
  const h = page(row('ticketmaster', 'M', 'Jack Whitehall', '2027-02-28', '14:00', 'Vaillant Live', 'Derby')); h.offers.push({ ref: { provider: 'gigsberg', source: 'gigsberg', id: 'g' }, url: 'https://gigsberg.example/g' })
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
  const h = page(row('ticketmaster', 'M', 'Charli xcx', '2027-02-19', '18:30', 'The O2', 'Greenwich')); h.offers.push({ ref: { provider: 'stubhub', source: 'stubhub', id: 'g' }, url: 'https://stubhub.example/g' })
  assert.deepEqual(reconcileFeed('stubhub', feed([row('stubhub', 'g', 'Charli xcx London', '2027-02-19', '18:30', 'Millennium Dome')]), [h]).changes, [])
})

describe('a read speaks only for its own source, and only for what it reached', () => {
  const show = (source: string, id: string, production: string, i: number): FeedRow => ({ ...row('spektrix', id, `Show ${production}`, `2027-05-${10 + i}`, '19:30', source), ref: { provider: 'spektrix', source, id }, production })
  const hold = (r: FeedRow) => page(r, { offers: [{ ref: r.ref, url: r.url, production: r.production }] })
  const derby = [0, 1, 2].map(i => show('derby_theatre', `10${i}AAAAAAAAAAAA`, i < 2 ? 'A' : 'B', i)), notts = [0, 1].map(i => show('nottingham_playhouse', `10${i}AAAAAAAAAAAA`, 'A', i))
  const held = [...derby, ...notts].map(hold)
  const absent = (p: ReturnType<typeof plan>) => p.changes.flatMap(c => c.kind === 'say' && c.said === 'absent' ? [`${c.ref.source}:${c.ref.id.slice(0, 3)}`] : [])
  test('Derby read in full and empty says nothing about Nottingham, though the ids and show names are alike', () => {
    assert.deepEqual(absent(reconcileFeed('spektrix', feed([]), held, 'derby_theatre')), ['derby_theatre:100', 'derby_theatre:101', 'derby_theatre:102'])
  })
  test('rows of another client are refused, not mixed in', () => {
    const p = reconcileFeed('spektrix', feed([...derby, notts[0]]), held, 'derby_theatre')
    assert.deepEqual(p.changes, []); assert.match(p.problems.join(), /1 rows belong to another source/)
  })
  test('one show\'s dates fail: that show is left alone, the rest is still checked', () => {
    assert.deepEqual(absent(reconcileFeed('spektrix', feed([], [{ production: 'A', why: 'HTTP 500' }]), held, 'derby_theatre')), ['derby_theatre:102'])
  })
  test('a held row whose show is not known is left alone when anything failed', () => {
    const blind = held.map(h => ({ ...h, offers: h.offers.map(o => ({ ref: o.ref, url: o.url })) }))
    assert.deepEqual(absent(reconcileFeed('spektrix', feed([], [{ production: 'A', why: 'HTTP 500' }]), blind, 'derby_theatre')), [])
  })
  test('asked about one show only, it is silent on the others', () => {
    assert.deepEqual(absent(reconcileFeed('spektrix', { ...feed([derby[0]]), covers: { productions: ['A'] } }, held, 'derby_theatre')), ['derby_theatre:101'])
  })
  test('the run record: partial reads and writes are never "ok"', () => {
    const read: FeedRead = { provider: 'spektrix', source: 'derby_theatre', ...feed([...derby, show('derby_theatre', '109AAAAAAAAAAAA', 'C', 9)]) }, p = plan(read, held)
    assert.equal(recordRun(read, p, { written: 1, failed: [] }).outcome, 'ok')
    assert.deepEqual([recordRun(read, p, { written: 0, failed: [{ id: 'x', why: 'slug taken' }] }).outcome, recordRun(read, p, { written: 0, failed: [] }).notAttempted], ['partial', 1])
    const part = { ...read, failed: [{ production: 'A', why: 'timeout' }] }; assert.equal(recordRun(part, plan(part, held), { written: 1, failed: [] }).outcome, 'partial')
    const none = { ...read, rows: [], failed: [{ production: null, why: 'HTTP 503' }] }; assert.equal(recordRun(none, plan(none, held), { written: 0, failed: [] }).outcome, 'failed')
  })
  test('a show that sells out and comes back is still one page', () => {
    const [h] = held, sold = applyChanges([h], reconcileFeed('spektrix', { ...feed([{ ...derby[0], said: 'sold_out' }]), covers: { productions: [] } }, [h], 'derby_theatre').changes, '2026-12-31')
    assert.equal(sold[0].status, 'sold_out')
    assert.equal(applyChanges(sold, reconcileFeed('spektrix', { ...feed([derby[0]]), covers: { productions: [] } }, sold, 'derby_theatre').changes, '2027-01-01')[0].status, 'live')
  })
})
test('timed entry at 10:00 and 10:15: a second seller\'s rows each go to their own slot; with two pages for one slot, a person decides', () => {
  const slot = (p: Provider, id: string, t: string) => row(p, id, 'Twist Museum', '2027-04-26', t, 'Twist Museum')
  const pages = [slot('ticketmaster', 'a', '10:00'), slot('ticketmaster', 'b', '10:15')].map(r => page(r))
  const p = reconcileFeed('see_tickets', feed([slot('see_tickets', '1', '10:15'), slot('see_tickets', '2', '10:00')]), pages)
  assert.deepEqual(p.changes.map(c => c.kind === 'attach' ? [c.row.ref.id, c.id.slice(-1)] : c.kind), [['2', 'a'], ['1', 'b']])
  assert.deepEqual(kinds(reconcileFeed('see_tickets', feed([slot('see_tickets', '1', '10:15')]), [...pages, page(slot('ticketmaster', 'c', '10:15'))])), ['review'])
})

describe('one id, two answers: a person decides', () => {
  const r = row('stubhub', '107287087', 'Brentford FC vs Brighton & Hove Albion FC', '2027-01-18', '20:00', 'Gtech Community Stadium')
  const other = { ...r, start: londonToUtcIso('2027-01-16', '15:00') }
  test('an id on two of our pages updates neither, whichever comes first, and its silence says nothing', () => {
    const a = page(other, { id: 'a' }), b = page(r, { id: 'b' }), moved = { ...r, start: londonToUtcIso('2027-01-19', '20:00'), url: 'https://stubhub.example/new' }
    for (const held of [[a, b], [b, a]]) {
      const p = reconcileFeed('stubhub', feed([moved]), held)
      assert.deepEqual(p.changes.map(c => c.kind === 'review' && [c.ids, c.why]), [[['a', 'b'], 'one seller id is on 2 of our pages']])
      assert.deepEqual(look(applyChanges(held, p.changes, '2026-12-31')), look(held))
      assert.deepEqual(reconcileFeed('stubhub', feed([]), held).changes, [])
      assert.deepEqual(kinds(reconcileFeed('stubhub', feed([{ ...r, said: 'cancelled' }]), held)), ['review'], 'nor is either cancelled')
    }
  })
  test('the feed giving one id twice with different facts updates, attaches and creates nothing', () => {
    for (const held of [[], [page(r)]]) for (const rows of [[r, other], [other, r]]) assert.deepEqual(kinds(reconcileFeed('stubhub', feed(rows), held)), ['review'])
    assert.deepEqual(kinds(reconcileFeed('stubhub', feed([r, { ...r, said: 'cancelled' }]), [page(r)])), ['review'])
    assert.deepEqual(kinds(reconcileFeed('stubhub', feed([r, { ...r }]), [])), ['create'], 'an exact repeat is only a repeat')
  })
})
test('a read too small to believe is a failed run: its rows are not used either', () => {
  const many = Array.from({ length: 40 }, (_, i) => row('see_tickets', `s${i}`, `Act ${i}`, '2027-05-01', '19:30', `Hall ${i}`)), held = many.map(x => page(x))
  const read: FeedRead = { provider: 'see_tickets', source: 'see_tickets', ...feed([{ ...many[0], title: 'Changed' }, row('see_tickets', 'new', 'New Act', '2027-05-02', '19:30')]) }, p = plan(read, held)
  assert.equal(p.rejected, true); assert.deepEqual(p.changes, [])
  const rec = recordRun(read, p, { written: 0, failed: [] })
  assert.deepEqual([rec.read, rec.outcome], ['failed', 'failed'])
  assert.equal(recordRun({ ...read, rows: many }, plan({ ...read, rows: many }, held), { written: 0, failed: [] }).outcome, 'ok')
})

// Cancelled as a whole by its promoters. On 1 Jan 2027 Ticketmaster's rows were cancelled, and StubHub's own copies of
// these four dates were still on sale (Glasgow under another name for the Hydro).
describe("acceptance: Hear'Say & Liberty X, the cancelled 2027 tour", () => {
  const tour: Array<[day: string, time: string, tmTitle: string, tmVenue: string, city: string, shId: string, shVenue: string]> = [
    ['2027-04-25', '18:30', "Hear'Say / Liberty X - Popstars: The Originals", 'The Brighton Centre', 'Brighton', '107672147', 'The Brighton Centre'],
    ['2027-04-28', '18:30', "Hear'Say/Liberty X - Popstars: The Originals", 'Utilita Arena Cardiff', 'Cardiff', '107672148', 'Utilita Arena Cardiff'],
    ['2027-05-05', '18:30', "Hear'Say / Liberty X: Popstars: The Originals", 'OVO Hydro', 'Glasgow', '107674046', 'OVO Hydro Arena Glasgow'],
    ['2027-05-07', '18:00', "Hear'say & Liberty X - Popstars: the Originals", 'The O2', 'London', '107672151', 'The O2 Arena'],
  ]
  const tm = tour.map(([d, t, title, v, c], i) => row('ticketmaster', `TM${i}`, title, d, t, v, c))
  const copy = (p: Provider) => tour.map(([d, t, , , c, id, v]) => row(p, p === 'stubhub' ? id : `${p}${id}`, p === 'stubhub' ? "Hear'Say & Liberty X" : `Hear'Say & Liberty X ${c}`, d, t, v, c))
  const other = row('ticketmaster', 'OTHER', 'Another Act', '2027-05-05', '21:30', 'OVO Hydro', 'Glasgow')
  const on = (h: HeldPerformance[]) => h.filter(x => !['cancelled', 'postponed', 'unlisted'].includes(x.status)).map(x => x.title)
  const go = (held: HeldPerformance[], p: Provider, rows: FeedRow[], at: string, via: 'feed' | 'direct' = 'feed') => applyChanges(held, reconcileFeed(p, feed(rows), held).changes, at, via)
  const cancel = (held: HeldPerformance[]) => go(held, 'ticketmaster', [...tm.map(r => ({ ...r, said: 'cancelled' as const })), other], '2026-12-20')
  const both = () => [...tm, other, ...copy('stubhub')].map(r => page(r))   // the state found on the live site: two pages a date

  test('copies already on sale go off with the show, keep their page and link, and stay off', () => {
    let held = go(cancel(both()), 'stubhub', copy('stubhub'), '2026-12-21')
    assert.deepEqual(on(held), ['Another Act']); assert.equal(held.length, 9, 'no page is removed or added')
    for (const r of copy('stubhub')) assert.ok(held.some(h => h.id === `page:${refKey(r.ref)}` && h.status === 'cancelled' && h.offers[0].url === r.url && h.claims!.some(c => c.source === 'ticketmaster' && c.said === 'cancelled')), 'who cancelled it is kept')
    for (let day = 22; day < 27; day++) for (const p of ['gigsberg', 'stubhub', 'council'] as Provider[]) { held = go(held, p, copy(p), `2026-12-${day}`); assert.deepEqual(on(held), ['Another Act'], `${p}, ${day} Dec`); assert.equal(held.length, 9) }
    assert.deepEqual(reconcileFeed('stubhub', feed(copy('stubhub')), held).changes, [], 'nothing more to do')
  })
  test('with no copy held, none is made', () => {
    for (const p of ['stubhub', 'gigsberg', 'council'] as Provider[]) { const held = cancel([...tm, other].map(r => page(r))), plan = reconcileFeed(p, feed(copy(p)), held); assert.deepEqual(kinds(plan), ['review', 'review', 'review', 'review'], p); assert.deepEqual(on(applyChanges(held, plan.changes, '2026-12-22')), ['Another Act']) }
  })
  test('stopped after any single change and run again: the same end', () => {
    const held = cancel(both()), plan = reconcileFeed('stubhub', feed(copy('stubhub')), held), whole = look(applyChanges(held, plan.changes, '2026-12-21'))
    assert.deepEqual(kinds(plan), Array(4).fill('follow'))
    for (let n = 0; n <= plan.changes.length; n++) assert.deepEqual(look(go(applyChanges(held, plan.changes.slice(0, n), '2026-12-21'), 'stubhub', copy('stubhub'), '2026-12-22')), whole, `after ${n}`)
  })
  test('resale is not removed in general: the same copies stay on sale while the tour is on', () => {
    const held = go(both(), 'stubhub', copy('stubhub'), '2026-12-21'); assert.equal(on(held).length, 9)
  })
  test('if Ticketmaster itself puts a date back, its copy comes back too', () => {
    const off = go(cancel(both()), 'stubhub', copy('stubhub'), '2026-12-21'), back = go(off, 'ticketmaster', [...tm, other], '2027-01-05', 'direct')
    assert.equal(on(go(back, 'stubhub', copy('stubhub'), '2027-01-06')).length, 9)
  })
  test('relisted by Ticketmaster under a new id for the same night: the show is on, and its copy stays', () => {
    const held = [...cancel(both()), page({ ...tm[2], ref: { ...tm[2].ref, id: 'NEW' }, url: 'https://ticketmaster.example/NEW' })]
    assert.ok(go(held, 'stubhub', copy('stubhub'), '2026-12-21').find(h => h.id === 'page:' + refKey(copy('stubhub')[2].ref))!.status === 'live')
  })
  test('a cancellation nobody is on record as saying is a question, not a reason to take the copy off', () => {
    const held = both().map(h => h.ref!.provider === 'ticketmaster' && h.title !== 'Another Act' ? { ...h, status: 'cancelled' as const, claims: [] } : h)
    assert.deepEqual(kinds(reconcileFeed('stubhub', feed(copy('stubhub')), held)), Array(4).fill('review'))
  })
})

// Everything already listed is looked at before a new page is made (2 Jan 2027, from the live sellers' lists).
describe('a new page is a question when something like it is there already', () => {
  const made = (r: FeedRow, ...held: FeedRow[]) => kinds(reconcileFeed(r.ref.provider, feed([r]), held.map(h => page(h))))
  test('another day of an event that has one page', () => {
    const day1 = row('ticketmaster', 'A1', 'Ashes 1st Test - Day 1', '2027-06-18', '11:00', 'Edgbaston', 'Birmingham')
    assert.deepEqual(made(row('stubhub', 'A3', 'Ashes 1st Test - Day 3', '2027-06-20', '11:00', 'Edgbaston', 'Birmingham'), day1), ['review'])
    assert.deepEqual(made(row('stubhub', 'L3', 'Ashes 2nd Test - Day 3', '2027-07-02', '11:00', "Lord's", 'London'), day1), ['create'])
  })
  test('the same night under another name, in that very building', () => {
    const punk = row('ticketmaster', 'P', 'Anarchy in the U.K Tour - Celebrating 50 Years of Punk', '2027-12-04', '19:00', 'O2 Academy Leeds', 'Leeds')
    assert.deepEqual(made(row('gigsberg', 'P2', 'Sex Pistols feat. Frank Carter', '2027-12-04', '19:00', 'O2 Academy Leeds', 'Leeds'), punk), ['review'])
    assert.deepEqual(made(row('gigsberg', 'P3', 'Sex Pistols feat. Frank Carter', '2027-12-04', '19:00', 'Brudenell Social Club', 'Leeds'), punk), ['create'])
    assert.deepEqual(made(row('gigsberg', 'P4', 'Late Night Karaoke Club', '2027-12-04', '23:00', 'O2 Academy Leeds', 'Leeds'), punk), ['create'], 'hours later: another event')
  })
  test('only its premium tickets are listed: the show still gets its page', () => {
    assert.deepEqual(made(row('gigsberg', 'J', 'Joe Lycett', '2027-10-29', '18:00', 'York Barbican', 'York'), row('ticketmaster', 'JP', 'Joe Lycett - Venue Premium Tickets', '2027-10-29', '18:00', 'York Barbican', 'York')), ['create'])
  })
})
