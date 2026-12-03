import { test } from 'node:test'
import assert from 'node:assert/strict'
import { organiserDomain, tidyOrganiserName, groupOrganisers, pickPrimary } from './organiserGroupCore.ts'

test('organiserDomain', () => {
  assert.equal(organiserDomain('https://www.ulsterorchestra.org.uk/'), 'ulsterorchestra.org.uk')
  assert.equal(organiserDomain('ulsterorchestra.org.uk/whats-on'), 'ulsterorchestra.org.uk')
  assert.equal(organiserDomain('HTTP://WWW.Example.com'), 'example.com')
  assert.equal(organiserDomain('https://www.facebook.com/someclub'), null)
  assert.equal(organiserDomain('https://m.facebook.com/someclub'), null)
  assert.equal(organiserDomain('https://linktr.ee/x'), null)
  assert.equal(organiserDomain('https://www.eventbrite.co.uk/o/abc'), null)
  assert.equal(organiserDomain(''), null)
  assert.equal(organiserDomain(null), null)
  assert.equal(organiserDomain('not a url'), null)
})

test('tidyOrganiserName', () => {
  assert.equal(tidyOrganiserName('Ulster oRCHESTRA'), 'Ulster Orchestra')
  assert.equal(tidyOrganiserName('ulster orchestra'), 'Ulster Orchestra')
  assert.equal(tidyOrganiserName('Ulster Orchestra'), 'Ulster Orchestra')
  assert.equal(tidyOrganiserName('KOKO Camden'), 'KOKO Camden')
  assert.equal(tidyOrganiserName('DJ Shadow  Nights'), 'DJ Shadow Nights')
  assert.equal(tidyOrganiserName('iSing Choir'), 'iSing Choir')
})

test('groupOrganisers joins accounts with the same website only', () => {
  const hannah = { id: 'a', name: 'Ulster oRCHESTRA', slug: 'ulster-orchestra-462ded1d', website: 'https://www.ulsterorchestra.org.uk/' }
  const info = { id: 'b', name: 'Ulster Orchestra', slug: 'ulster-orchestra-238ec77d', website: 'https://ulsterorchestra.org.uk' }
  const other = { id: 'c', name: 'Club', slug: 'club', website: 'https://club.co.uk' }
  const fb1 = { id: 'd', name: 'One', slug: 'one', website: 'https://facebook.com/one' }
  const fb2 = { id: 'e', name: 'Two', slug: 'two', website: 'https://facebook.com/two' }
  assert.deepEqual(groupOrganisers(hannah, [hannah, info, other]).map(o => o.id), ['a', 'b'])
  assert.deepEqual(groupOrganisers(fb1, [fb1, fb2]).map(o => o.id), ['d'])
  assert.equal(pickPrimary([hannah, info], { a: 5, b: 2 }).id, 'a')
  assert.equal(pickPrimary([hannah, info], { a: 1, b: 2 }).id, 'b')
})
