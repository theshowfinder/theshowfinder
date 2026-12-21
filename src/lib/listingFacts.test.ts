import { test } from 'node:test'
import assert from 'node:assert/strict'
import { supportFromFeed, ageFromListing, listingFacts } from './listingFacts.ts'

test('support act only when it is a different act', () => {
  assert.equal(supportFromFeed('Country to Country 2027', 'Lainey Wilson', 'Midland'), 'Midland')
  assert.equal(supportFromFeed('Martin Stephenson & The Daintees', 'Martin Stephenson & The Daintees', 'Martin Stephenson and The Daintees'), null)
  assert.equal(supportFromFeed('Mad Dog Mcrea + Support', 'Mad Dog Mcrea', 'Mad Dog McRea'), null)
  assert.equal(supportFromFeed('Gig', 'Band', 'Support TBA'), null)
  assert.equal(supportFromFeed('Gig', 'Band', ''), null)
})

test('age limit only when the listing states one', () => {
  assert.equal(ageFromListing('Doors 7pm. 14+ (under 16s accompanied by an adult)'), 'The listing says this event is 14+ only.')
  assert.equal(ageFromListing('Strictly over 18s only. Photo ID required.'), 'The listing says: "Strictly over 18s only."')
  assert.equal(ageFromListing('All children must have a ticket.No under 16s in the Standing areas.No smoking.'), 'The listing says: "No under 16s in the Standing areas."')
  assert.equal(ageFromListing('AGE RESTRICTION: 14+ Only'), 'The listing says this event is 14+ only.')
  assert.equal(ageFromListing('This event is for ages 16+. All under 18s must be accompanied.'), 'The listing says this event is 16+ only.')
  assert.equal(ageFromListing('A great night of music for all the family.'), null)
  assert.equal(ageFromListing('Tickets £18+ booking fee'), null)
})

test('doors from the listing text', () => {
  const f = listingFacts({ title: 'X', start_date: '2027-03-01T20:00:00Z', primary_artist: 'X', second_artist: null, feed_description: 'DOORS: 19:00&nbsp;START: 20:00' })
  assert.ok(f.doors_time)
})
