import test from 'node:test'
import assert from 'node:assert/strict'
import { promoterMisfit, isEntertainmentEvent, ticketSiteOrganiser, organiserPageDetails } from './promoterFit.ts'

test('the wrong people from the first finder are out, promoters are in', () => {
  for (const name of ['Chartered Institute of Information Security', 'Darwin Gray', 'Edinburgh Food Project', 'Hastings Events', 'CIOB South Yorkshire', 'Up & Running', 'Coppa Club', 'Chambers Wales South East, South West and Mid'])
    assert.ok(promoterMisfit({ name, sample_event: 'Annual networking dinner' }), name)
  assert.ok(promoterMisfit({ name: 'Edinburgh Architectural Association', sample_event: 'Lecture: modern housing' }))
  assert.equal(promoterMisfit({ name: 'EMBC Events UK', sample_event: 'Grotty Gathering: Boxing Day Rave' }), null)
  assert.equal(promoterMisfit({ name: 'COBO', sample_event: 'COBO : Comedy Shutdown Christmas Special' }), null)
  assert.equal(promoterMisfit({ name: 'Live at the Vinyl Whistle', sample_event: 'Troubadour at The Vinyl Whistle - live gig' }), null)
  assert.ok(promoterMisfit({ name: "Hope House Children's Hospices", sample_event: 'Telford Dark Run 2026' }))
  assert.ok(promoterMisfit({ name: 'Cardiff City House of Sport', sample_event: 'Cardiff City Matchday Parking' }))
  assert.ok(promoterMisfit({ name: 'Paint Club', sample_event: 'Paint and Sip - Disco Nights' }))
})

test('entertainment events only', () => {
  assert.equal(isEntertainmentEvent('This Is Not A Christmas Gig With Maddie'), true)
  assert.equal(isEntertainmentEvent('Paint and Sip - Festive Starry Night'), false)
  assert.equal(isEntertainmentEvent('Cyber security networking breakfast'), false)
})

test('organisers on ticket sites', () => {
  assert.deepEqual(ticketSiteOrganiser('https://www.ticketsource.com/monday-club-events/liam-o-maonlai/e-mvjmzr'), { site: 'ticketsource', slug: 'monday-club-events', page: 'https://www.ticketsource.com/monday-club-events' })
  assert.deepEqual(ticketSiteOrganiser('https://www.tickettailor.com/events/earlsdoncarnegiecommunitylibrary/2289612?utm_medium=x'), { site: 'tickettailor', slug: 'earlsdoncarnegiecommunitylibrary', page: 'https://www.tickettailor.com/events/earlsdoncarnegiecommunitylibrary' })
  assert.equal(ticketSiteOrganiser('https://www.skiddle.com/e/42807016'), null)
  const html = '<title>Monday Club Events | TicketSource</title><a href="https://www.facebook.com/mondayclub">f</a><a href="https://www.ticketsource.com/x">t</a><a href="https://mondayclub.co.uk/">site</a>'
  assert.deepEqual(organiserPageDetails(html), { name: 'Monday Club Events', website: 'https://mondayclub.co.uk/', facebook: 'https://www.facebook.com/mondayclub', instagram: null })
})
