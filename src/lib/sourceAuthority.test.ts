import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { decideStart, decideStatus, sellsAtFaceValue, sellsTickets, type Said, type Source, type StatusClaim } from './sourceAuthority.ts'

const claim = (source: Source, said: Said, day: number, o: Partial<StatusClaim> = {}): StatusClaim => ({ source, from: `${source}/x:1`, said, since: `2026-12-${String(day).padStart(2, '0')}`, via: 'feed', ...o })
/** The same answer in every order the claims could have been imported in. */
function decide(...claims: StatusClaim[]) {
  const orders = (l: StatusClaim[]): StatusClaim[][] => l.length < 2 ? [l] : l.flatMap((x, i) => orders([...l.slice(0, i), ...l.slice(i + 1)]).map(r => [x, ...r]))
  const all = orders(claims).map(decideStatus)
  for (const d of all) assert.deepEqual(d, all[0], 'import order changed the answer')
  return all[0]
}

describe('a cancellation stands', () => {
  test('Trainspotting: tourism and resale feeds read later do not revive it', () => {
    const d = decide(claim('ticketmaster', 'live', 1), claim('ticketmaster', 'cancelled', 10), claim('council', 'live', 12), claim('stubhub', 'live', 13))
    assert.equal(d.status, 'cancelled'); assert.equal(d.review, false)
  })
  test('an older "on" from a higher source does not beat a newer cancellation; a person is told', () => {
    const d = decide(claim('ticketmaster', 'live', 1), claim('see_tickets', 'cancelled', 10))
    assert.equal(d.status, 'cancelled'); assert.equal(d.review, true)
  })
  test('nor does it by being read again: a repeat keeps the day it was first heard', () => {
    // The writer records only news, so the later reads of "live" add nothing. If one did, it is still a feed without proof.
    assert.equal(decide(claim('ticketmaster', 'live', 1), claim('see_tickets', 'cancelled', 10), claim('ticketmaster', 'live', 11)).status, 'cancelled')
  })
  test('a stale file read late, dated by its own timestamp, changes nothing', () => {
    const d = decide(claim('ticketmaster', 'cancelled', 10), claim('ticketmaster', 'live', 15, { sourceAt: '2026-12-05' }))
    assert.equal(d.status, 'cancelled')
  })
  test('the same seller\'s feed listing it again without proof: still off, and flagged', () => {
    const d = decide(claim('see_tickets', 'cancelled', 10), claim('see_tickets', 'live', 15))
    assert.equal(d.status, 'cancelled'); assert.equal(d.review, true)
  })
  test('the seller dropping it afterwards does not take it back', () => assert.equal(decide(claim('ticketmaster', 'cancelled', 10), claim('ticketmaster', 'absent', 11), claim('council', 'live', 12)).status, 'cancelled'))
  test('said on the same day as "on": cancelled', () => assert.equal(decide(claim('ticketmaster', 'live', 10), claim('ticketmaster', 'cancelled', 10)).status, 'cancelled'))
  test('postponed is kept apart from cancelled', () => assert.equal(decide(claim('ticketmaster', 'live', 1), claim('ticketmaster', 'postponed', 10)).status, 'postponed'))
})

describe('a cancellation is undone only with proof', () => {
  test('the seller\'s own system asked directly, or a newer date from the seller', () => {
    assert.equal(decide(claim('spektrix', 'cancelled', 10), claim('spektrix', 'live', 12, { via: 'direct' })).status, 'live')
    assert.equal(decide(claim('see_tickets', 'cancelled', 10, { sourceAt: '2026-12-09' }), claim('see_tickets', 'live', 12, { sourceAt: '2026-12-11' })).status, 'live')
  })
  test('a source below the one that cancelled cannot, even asked directly', () => assert.equal(decide(claim('ticketmaster', 'cancelled', 10), claim('see_tickets', 'live', 12, { via: 'direct' })).status, 'cancelled'))
  test('a person can; a cancellation announced after that is news again', () => {
    const person = claim('person', 'live', 12, { via: 'person', from: 'person:chris' })
    assert.equal(decide(claim('ticketmaster', 'cancelled', 10), person).status, 'live')
    const d = decide(claim('ticketmaster', 'cancelled', 10), person, claim('see_tickets', 'cancelled', 14))
    assert.equal(d.status, 'cancelled'); assert.equal(d.review, true)
  })
  test('a person who cancels is not overruled by any feed', () => assert.equal(decide(claim('person', 'cancelled', 10, { via: 'person' }), claim('ticketmaster', 'live', 12, { via: 'direct' })).status, 'cancelled'))
})

describe('cancelled, unlisted, sold out and "could not read" are four things', () => {
  test('silence everywhere: unlisted, and any source can bring it back', () => {
    assert.equal(decide(claim('council', 'live', 1), claim('council', 'absent', 5)).status, 'unlisted')
    assert.equal(decide(claim('council', 'live', 1), claim('council', 'absent', 5), claim('gigsberg', 'live', 6)).status, 'live')
    assert.equal(decide(claim('council', 'live', 1), claim('council', 'absent', 5), claim('council', 'live', 7)).status, 'live')
  })
  test('one theatre silent, another client still listing: live', () => assert.equal(decide(claim('spektrix', 'absent', 5, { from: 'spektrix/derby:1' }), claim('spektrix', 'live', 1, { from: 'spektrix/nottingham:1' })).status, 'live'))
  test('a failed read keeps the last confirmed status, whatever it was', () => {
    for (const s of ['live', 'sold_out', 'cancelled', 'postponed'] as const) assert.equal(decide(claim('spektrix', s, 1), claim('spektrix', 'unknown', 5)).status, s)
    assert.equal(decide(claim('council', 'absent', 1), claim('council', 'unknown', 5)).status, 'unlisted')
    assert.equal(decide(claim('spektrix', 'unknown', 5)).status, 'unknown')
  })
  test('sold out is on, not off; the seller decides, not a listing', () => {
    assert.equal(decide(claim('ticketmaster', 'sold_out', 5), claim('council', 'live', 6)).status, 'sold_out')
    assert.equal(decide(claim('ticketmaster', 'sold_out', 5), claim('ticketmaster', 'live', 7)).status, 'live')
  })
})

describe('which start is shown', () => {
  const t = (source: Source, start: string, since = '2026-12-01', hasTime = true) => ({ source, start, hasTime, since })
  test('Wales v England Women: the seller\'s 14:45 stands, and the later 16:45 is put to a person', () => {
    const d = decideStart([t('ticketmaster', '2027-04-10T13:45:00Z'), t('council', '2027-04-10T15:45:00Z', '2026-12-30')])
    assert.equal(d?.start, '2027-04-10T13:45:00Z'); assert.equal(d?.review, true)
  })
  test('a time set by hand stays; a seller\'s later change is flagged, an older one is not', () => {
    const person = t('person', '2026-12-30T20:30:00Z', '2026-12-27')
    assert.deepEqual([decideStart([person, t('ticketmaster', '2026-12-30T08:00:00Z', '2026-12-28')])].map(d => [d?.by, d?.review]), [['person', true]])
    assert.equal(decideStart([person, t('ticketmaster', '2026-12-30T08:00:00Z', '2026-12-01')])?.review, false)
  })
  test('one source moves its own date: the latest by its own timestamp, not by import order', () => {
    const old = { ...t('see_tickets', '2027-03-01T19:30:00Z', '2026-12-20'), sourceAt: '2026-11-01' }, moved = { ...t('see_tickets', '2027-03-08T19:30:00Z', '2026-12-10'), sourceAt: '2026-12-09' }
    for (const l of [[old, moved], [moved, old]]) assert.equal(decideStart(l)?.start, moved.start)
  })
  test('a date without a time takes the time from the next source, but never another day', () => {
    assert.equal(decideStart([t('ticketmaster', '2027-03-20T00:00:00Z', '2026-12-01', false), t('see_tickets', '2027-03-20T19:30:00Z')])?.by, 'see_tickets')
    const d = decideStart([t('ticketmaster', '2027-03-20T00:00:00Z', '2026-12-01', false), t('gigsberg', '2027-03-21T19:30:00Z')])
    assert.equal(d?.by, 'ticketmaster'); assert.deepEqual(d?.disagree, ['gigsberg'])
  })
})
test('tourism pages inform, they do not sell; resale is not face value', () => {
  assert.equal(sellsTickets('council'), false); assert.equal(sellsTickets('stubhub'), true)
  assert.deepEqual((['ticketmaster', 'spektrix', 'organiser', 'see_tickets', 'stubhub', 'gigsberg', 'council'] as Source[]).filter(sellsAtFaceValue), ['ticketmaster', 'spektrix', 'organiser', 'see_tickets'])
})
