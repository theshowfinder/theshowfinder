import { test } from 'node:test'
import assert from 'node:assert/strict'
import { eventWorthIndexing, sellerCount, storyWorthIndexing, venueWorthIndexing } from './pageValue.ts'

test('events: comparison, organiser listings, or price plus facts', () => {
  const tmOnly = { source: null, category: 'concert', tickets_url: 'https://www.ticketmaster.co.uk/x' }
  assert.equal(eventWorthIndexing(tmOnly), false)
  assert.equal(eventWorthIndexing({ ...tmOnly, stubhub_url: 'https://www.stubhub.co.uk/x' }), true)
  assert.equal(eventWorthIndexing({ source: 'see_tickets', category: 'concert', see_tickets_affiliate_url: 'x', price_from: 12 }), false)
  assert.equal(eventWorthIndexing({ source: 'see_tickets', category: 'concert', price_from: 12 }), false)
  assert.equal(eventWorthIndexing({ source: 'see_tickets', category: 'concert', see_tickets_affiliate_url: 'x', price_from: 12, doors_time: '2027-01-01T19:00:00Z' }), true)
  assert.equal(eventWorthIndexing({ source: 'organiser', category: 'local' }), true)
  assert.equal(eventWorthIndexing({ source: 'bristol_council', category: 'family', tickets_url: 'a', own_ticket_url: 'b' }), false)
  assert.equal(sellerCount({ source: null, category: null, tickets_url: 'a', gigsberg_affiliate_url: 'b', ttd_url: 'c' }), 3)
  // Three of four: price, show facts, other tour dates, venue facts.
  assert.equal(eventWorthIndexing({ ...tmOnly, price_from: 30, otherDates: 5, venueFacts: true }), true)
  assert.equal(eventWorthIndexing({ ...tmOnly, otherDates: 5, venueFacts: true }), false)
  assert.equal(eventWorthIndexing({ ...tmOnly, age: '14+', otherDates: 2, venueFacts: true }), true)
  assert.equal(eventWorthIndexing({ ...tmOnly, price_from: 30, otherDates: 1, venueFacts: true }), false)
  assert.equal(eventWorthIndexing({ source: null, category: 'concert', price_from: 30, otherDates: 5, venueFacts: true }), false)
})

test('news: recent headline stories only', () => {
  const now = Date.parse('2026-12-18T00:00:00Z')
  assert.equal(storyWorthIndexing({ is_headline: true, published_at: '2026-12-01T00:00:00Z' }, now), true)
  assert.equal(storyWorthIndexing({ is_headline: false, published_at: '2026-12-01T00:00:00Z' }, now), false)
  assert.equal(storyWorthIndexing({ is_headline: true, published_at: '2026-08-01T00:00:00Z' }, now), false)
  assert.equal(storyWorthIndexing({ is_headline: true, published_at: '2026-08-01T00:00:00Z' }, now, true), true)
  assert.equal(storyWorthIndexing({ is_headline: false, published_at: '2026-08-01T00:00:00Z' }, now, true), false)
})

test('venues: three shows, or something on plus real facts about the place', () => {
  assert.equal(venueWorthIndexing({ upcoming: 3 }), true)
  assert.equal(venueWorthIndexing({ upcoming: 0, address: '1 High St', postcode: 'AB1 2CD', website: 'x' }), false)
  assert.equal(venueWorthIndexing({ upcoming: 2 }), false)
  assert.equal(venueWorthIndexing({ upcoming: 2, address: '1 High St', postcode: 'AB1 2CD', website: 'https://t.co' }), true)
  assert.equal(venueWorthIndexing({ upcoming: 1, address: '1 High St', postcode: 'AB1 2CD', capacity: 120 }), true)
  assert.equal(venueWorthIndexing({ upcoming: 1, address: '1 High St', postcode: '' , website: 'x' }), false)
})
