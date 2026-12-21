import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickVenueReplacement, slugPart } from './venueSlugFix.ts'

test('wrong town on an old venue link', () => {
  assert.equal(pickVenueReplacement('barrowland-ballroom-bath', 'barrowland-ballroom', [{ slug: 'barrowland-ballroom-glasgow', city: 'Glasgow' }]), 'barrowland-ballroom-glasgow')
  assert.equal(pickVenueReplacement('hampden-park-edinburgh', 'hampden-park', [
    { slug: 'hampden-park-glasgow', city: 'Glasgow' }, { slug: 'hampden-park-national-stadium-glasgow', city: 'Glasgow' }]), 'hampden-park-glasgow')
  assert.equal(pickVenueReplacement('stageleeds-edinburgh', 'stageleeds', [{ slug: 'stageleeds-leeds', city: 'Leeds' }]), 'stageleeds-leeds')
})

test('ambiguous stays a 404', () => {
  // A Stand venue really is in Edinburgh: the old link may have meant that one.
  assert.equal(pickVenueReplacement('the-stand-edinburgh', 'the-stand', [
    { slug: 'the-stand-glasgow', city: 'Glasgow' }, { slug: 'the-stand-comedy-club-edinburgh-edinburgh', city: 'Edinburgh' }]), null)
  assert.equal(pickVenueReplacement('x-hall-bath', 'x-hall', [{ slug: 'x-hall-leeds', city: 'Leeds' }, { slug: 'x-hall-york', city: 'York' }]), null)
  assert.equal(pickVenueReplacement('x-hall-bath', 'x-hall', [{ slug: 'x-hall-leeds', city: 'Leeds', duplicate_of: 'abc' }]), 'x-hall-leeds')
  assert.equal(slugPart('Tyne And Wear'), 'tyne-and-wear')
})
