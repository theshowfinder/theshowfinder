import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanThirdPartyLink, monetisedOwnLink, sellerPage } from './ownLinkAffiliate.ts'

test("another partner's Impact Ticketmaster link goes through our hop", () => {
  const theirs = 'https://ticketmaster.evyy.net/c/4066575/1965662/24023?u=' + encodeURIComponent('https://www.ticketmaster.co.uk/event/1F006')
  assert.deepEqual(sellerPage(theirs), { provider: 'tm', page: 'https://www.ticketmaster.co.uk/event/1F006' })
  assert.equal(monetisedOwnLink(theirs), '/out/tm?u=' + encodeURIComponent('https://www.ticketmaster.co.uk/event/1F006'))
})
test('plain Ticketmaster and See Tickets pages go through our hop', () => {
  assert.match(monetisedOwnLink('https://www.ticketmaster.co.uk/x/event/1')!, /^\/out\/tm\?u=/)
  assert.match(monetisedOwnLink('https://theatre.ticketmaster.co.uk/x')!, /^\/out\/tm\?u=/)
  assert.match(monetisedOwnLink('https://www.seetickets.com/event/x/1')!, /^\/out\/st\?u=/)
  const awin = 'https://www.awin1.com/cread.php?awinmid=7816&awinaffid=999&ued=' + encodeURIComponent('https://www.seetickets.com/event/y/2')
  assert.equal(sellerPage(awin)?.page, 'https://www.seetickets.com/event/y/2')
})
test('everything else is left alone', () => {
  assert.equal(monetisedOwnLink('https://www.visitbristol.co.uk/event/abc'), 'https://www.visitbristol.co.uk/event/abc')
  // Another site's Fever link is unwrapped to the plain Fever page (we have no Fever programme; it is not theirs to earn).
  assert.equal(monetisedOwnLink('https://fever.pxf.io/abc?u=https%3A%2F%2Ffeverup.com'), 'https://feverup.com/')
  assert.equal(monetisedOwnLink('not a url'), 'not a url')
  assert.equal(monetisedOwnLink(null), null)
})

test("other sites' affiliate wrapping and tracking come off feed links (15 Dec 2026 audit)", () => {
  assert.equal(cleanThirdPartyLink('https://fever.pxf.io/c/4066575/3765557/16345?prodsku=119717&u=https%3A%2F%2Ffeverup.com%2Fm%2F119717&intsrc=APIG_30547'), 'https://feverup.com/m/119717')
  assert.equal(cleanThirdPartyLink('https://prf.hn/click/camref:1011l7Mt6/destination:https://www.atgtickets.com/shows/x/palace-theatre-manchester/'), 'https://www.atgtickets.com/shows/x/palace-theatre-manchester/')
  assert.equal(cleanThirdPartyLink('https://www.eventbrite.co.uk/e/2005629487788?aff=oddtdtcreator&utm_medium=culturehosts&utm_source=x'), 'https://www.eventbrite.co.uk/e/2005629487788')
  assert.equal(cleanThirdPartyLink('https://www.skiddle.com/festivals/feast-on/?sktag=15210'), 'https://www.skiddle.com/festivals/feast-on/')
  assert.equal(cleanThirdPartyLink('https://www.seetickets.com/event/a/b/3673187?awc=7816_1&AFF=aw'), 'https://www.seetickets.com/event/a/b/3673187')
  assert.equal(cleanThirdPartyLink('https://ticketmaster.evyy.net/c/4066575/2038758/24023?u=https%3A%2F%2Fwww.universe.com%2Fevents%2Fx-Y4GMHP%3Fref%3Dticketmaster&partnerpropertyid=4099276'), 'https://www.universe.com/events/x-Y4GMHP?ref=ticketmaster')
  assert.equal(cleanThirdPartyLink('https://www.ticketmaster.co.uk/xmas-manchester-22-12-2026/event/1F006465E12F650Dhttps://ticketmaster-uk.pxf.io/c/1306739/431519/7559?u='), 'https://www.ticketmaster.co.uk/xmas-manchester-22-12-2026/event/1F006465E12F650D')
  assert.equal(cleanThirdPartyLink('https://www.venue.co.uk/whats-on/show?date=2027-01-01'), 'https://www.venue.co.uk/whats-on/show?date=2027-01-01')
  assert.equal(cleanThirdPartyLink('not a url'), 'not a url')
  assert.equal(monetisedOwnLink('https://prf.hn/click/camref:1/destination:https://www.atgtickets.com/shows/y/'), 'https://www.atgtickets.com/shows/y/')
})

test('AXS pages go through our /out/ax hop', () => {
  const s = sellerPage('https://www.axs.com/uk/events/1383393/birmingham-international-tattoo?skin=x')
  assert.equal(s?.provider, 'ax')
})
