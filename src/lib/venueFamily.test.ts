import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { isExtraTitle } from './eventTitles.ts'
import { venueBuildingName, sameBuilding } from './venueFamily.ts'

const academy  = { id: 'v1', name: 'O2 Academy Birmingham',  city: 'Birmingham', postcode: 'B1 1DB' }
const academy2 = { id: 'v2', name: 'O2 Academy2 Birmingham', city: 'Birmingham', postcode: 'B1 1DB' }
const leeds    = { id: 'v3', name: 'O2 Academy Leeds',       city: 'Leeds',      postcode: 'LS1 3DT' }

describe('venue families', () => {
  test('rooms of one building share a building name', () => {
    assert.equal(venueBuildingName('O2 Academy2 Birmingham', 'Birmingham'), venueBuildingName('O2 Academy Birmingham', 'Birmingham'))
    assert.equal(sameBuilding(academy, academy2), 'name')
  })
  test('the same chain in another town is another building', () => {
    assert.equal(sameBuilding(academy, leeds), null)
  })
})

test('festival entry tickets are shows; tents and parking are extras', () => {
  assert.equal(isExtraTitle('Creamfields 2027 - 3 Day Camping - Standard'), false)
  assert.equal(isExtraTitle('Reading Festival 2027 - Weekend Non-Camping'), false)
  assert.equal(isExtraTitle('Creamfields 2027 - Non Camping Parking'), true)
  assert.equal(isExtraTitle('Download 2027 - RIP Luxury Yurt for 2 in Metal Meadow 2'), true)
  assert.equal(isExtraTitle('Reading Festival 2027 - Event Lineup T-Shirt'), true)
  assert.equal(isExtraTitle('Caravan Palace'), false)
  assert.equal(isExtraTitle('Souvenir - a Tribute to Orchestral Manoeuvres in the Dark'), false)
  assert.equal(isExtraTitle('The Caravan, Camping and Motorhome Show 2027'), false)
  assert.equal(isExtraTitle('Madness- Official Ticket and Hotel Bundls'), true)
  assert.equal(isExtraTitle('Kehlani VIP Upgrades (UPGRADE ONLY NO TICKET INCLUDED)'), true)
})

test('hotel / premium experience listings are extras (audit 9 Dec 2026)', () => {
  assert.equal(isExtraTitle('Official Premium Ticket & Hotel Experiences'), true)
  assert.equal(isExtraTitle('Muse - Official Premium Ticket & Hotel Experiences'), true)
  assert.equal(isExtraTitle('Kings of Leon + Bastille - Official Ticket and Hotel Bundls'), true)
  assert.equal(isExtraTitle('Premium Lager Festival'), false)
  assert.equal(isExtraTitle('The Hotel Cafe Tour'), false)
})
