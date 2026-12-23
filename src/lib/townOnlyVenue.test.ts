import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isTownOnlyVenue, venueFromTitle } from './townOnlyVenue.ts'

test('town-only venue names', () => {
  assert.equal(isTownOnlyVenue('Nottingham', 'Nottingham'), true)
  assert.equal(isTownOnlyVenue('MANCHESTER', 'Manchester'), true)
  assert.equal(isTownOnlyVenue('Nottingham, Nottinghamshire', 'Nottingham'), true)
  assert.equal(isTownOnlyVenue('', 'Bath'), true)
  assert.equal(isTownOnlyVenue('Nottingham Arena', 'Nottingham'), false)
  assert.equal(isTownOnlyVenue('Bath Forum', 'Bath'), false)
})

test('venue named in the title', () => {
  assert.equal(venueFromTitle('Christmas Eve Kids Party Night at The Anchor'), 'The Anchor')
  assert.equal(venueFromTitle("New Year's Eve at The Old Vol"), 'The Old Vol')
  assert.equal(venueFromTitle('New Year\'s Eve at Malt Cross'), 'Malt Cross')
  assert.equal(venueFromTitle('The Old Vol Christmas Eve Eve Party'), null)
  assert.equal(venueFromTitle('Breakfast at Tiffany\'s'), "Tiffany's")
})
