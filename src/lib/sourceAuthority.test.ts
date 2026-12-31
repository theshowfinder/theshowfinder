import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { decideStart, decideStatus, sellsAtFaceValue, sellsTickets, type Said, type Source, type StatusClaim } from './sourceAuthority.ts'

let n = 0
const c = (source: Source, said: Said): StatusClaim => ({ source, said, at: `2026-12-${String(10 + n++ % 20).padStart(2, '0')}` })
const status = (...claims: StatusClaim[]) => { n = 0; return decideStatus(claims).status }
const seq = (...s: Array<[Source, Said]>) => { n = 0; return status(...s.map(x => c(...x))) }

describe('who can cancel a show, and who can bring it back', () => {
  test('Trainspotting: a tourism site or resale feed read later does not revive it', () => {
    assert.equal(seq(['ticketmaster', 'live'], ['ticketmaster', 'cancelled'], ['council', 'live'], ['stubhub', 'live'], ['gigsberg', 'live']), 'cancelled')
  })
  test('nor once the seller has dropped it from its feed', () => assert.equal(seq(['ticketmaster', 'cancelled'], ['ticketmaster', 'absent'], ['council', 'live']), 'cancelled'))
  test('the seller itself, or a higher one, can bring it back', () => {
    assert.equal(seq(['ticketmaster', 'cancelled'], ['ticketmaster', 'live']), 'live')
    assert.equal(seq(['ticketmaster', 'cancelled'], ['organiser', 'live']), 'live')
    assert.equal(seq(['see_tickets', 'live'], ['ticketmaster', 'cancelled']), 'cancelled')
  })
  test('a resale or tourism "cancelled" does not overrule a seller still selling', () => assert.equal(seq(['ticketmaster', 'live'], ['council', 'cancelled'], ['stubhub', 'cancelled']), 'live'))
  test('YONEX badminton: a page that vanished is not a cancellation', () => {
    assert.equal(seq(['council', 'live'], ['council', 'absent']), 'unlisted')
    assert.equal(seq(['council', 'live'], ['council', 'absent'], ['gigsberg', 'live']), 'live')
    assert.equal(seq(['council', 'live'], ['council', 'absent'], ['council', 'live']), 'live')
  })
  test('a read that failed says nothing', () => assert.equal(seq(['spektrix', 'live'], ['spektrix', 'unknown']), 'live'))
  test('the order the claims are stored in does not matter', () => {
    n = 0; const claims = [c('council', 'live'), c('ticketmaster', 'cancelled'), c('council', 'live'), c('ticketmaster', 'absent')]
    for (const order of [[0, 1, 2, 3], [3, 2, 1, 0], [2, 0, 3, 1]]) assert.equal(decideStatus(order.map(i => claims[i])).status, 'cancelled')
  })
})

describe('which start is shown', () => {
  const t = (source: Source, start: string, hasTime = true, at = '2026-12-01') => ({ source, start, hasTime, at })
  test('Wales v England Women: the seller\'s 14:45 beats the tourism site\'s later 16:45', () => assert.equal(decideStart([t('ticketmaster', '2027-04-10T13:45:00Z'), t('council', '2027-04-10T15:45:00Z', true, '2026-12-30')])?.start, '2027-04-10T13:45:00Z'))
  test('a date without a time takes the time from the next source, but never another day', () => {
    assert.equal(decideStart([t('ticketmaster', '2027-03-20T00:00:00Z', false), t('see_tickets', '2027-03-20T19:30:00Z')])?.by, 'see_tickets')
    const d = decideStart([t('ticketmaster', '2027-03-20T00:00:00Z', false), t('gigsberg', '2027-03-21T19:30:00Z')])
    assert.equal(d?.by, 'ticketmaster'); assert.deepEqual(d?.disagree, ['gigsberg'])
  })
})
test('tourism pages inform, they do not sell; resale is not face value', () => {
  assert.equal(sellsTickets('council'), false); assert.equal(sellsTickets('stubhub'), true)
  assert.deepEqual((['ticketmaster', 'spektrix', 'organiser', 'see_tickets', 'stubhub', 'gigsberg', 'council'] as Source[]).filter(sellsAtFaceValue), ['ticketmaster', 'spektrix', 'organiser', 'see_tickets'])
})
