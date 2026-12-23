import { test } from 'node:test'
import assert from 'node:assert/strict'
import { impactDeepLink, pickCampaignLink, AXS_NAME, AXS_TRACKING_LINK } from './impactCampaigns.ts'

test('picks the active AXS campaign link, not other advertisers', () => {
  const list = [
    { AdvertiserName: 'Ticketmaster UK', TrackingLink: 'https://ticketmaster.evyy.net/c/1/2/3', ContractStatus: 'Active' },
    { AdvertiserName: 'AXS', CampaignName: 'AXS UK', TrackingLink: 'http://axs.sjv.io/c/8313471/111/222', ContractStatus: 'Active' },
  ]
  assert.equal(pickCampaignLink(list, AXS_NAME), 'https://axs.sjv.io/c/8313471/111/222')
  assert.equal(pickCampaignLink([{ AdvertiserName: 'Taxsaver', TrackingLink: 'https://x.sjv.io/c/1/2/3', ContractStatus: 'Active' }], AXS_NAME), null)
  assert.equal(pickCampaignLink([{ AdvertiserName: 'AXS', TrackingLink: 'https://axs.sjv.io/c/1/2/3', ContractStatus: 'Expired' }], AXS_NAME), null)
})

test('deep link carries the destination and tag', () => {
  const link = impactDeepLink('https://axs.sjv.io/c/8313471/111/222', 'https://www.axs.com/uk/events/1383393/x?a=1', 'evt-x')
  const u = new URL(link)
  assert.equal(u.hostname, 'axs.sjv.io')
  assert.equal(u.searchParams.get('u'), 'https://www.axs.com/uk/events/1383393/x?a=1')
  assert.equal(u.searchParams.get('subId1'), 'evt-x')
})

test('our AXS link deep-links to the show page', () => {
  const u = new URL(impactDeepLink(AXS_TRACKING_LINK, 'https://www.axs.com/uk/events/1383393/x', 'evt-x'))
  assert.equal(u.origin + u.pathname, 'https://axs-uk.sjv.io/c/8313471/1872308/22439')
  assert.equal(u.searchParams.get('u'), 'https://www.axs.com/uk/events/1383393/x')
})
