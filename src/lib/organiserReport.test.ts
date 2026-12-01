import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildOrganiserReport } from './organiserReport.ts'

const site = 'https://www.theshowfinder.com'

test('one event: views, clicks and tickets', () => {
  const r = buildOrganiserReport({ name: 'Disco Club', promoter: false, site }, [{ title: 'Disco Night', slug: 'disco-night-x', views: 143, clicks: 12, tickets: 20, checkedIn: 17, featured: true }])!
  assert.equal(r.subject, 'Disco Night: 143 people looked at it on TheShowFinder')
  assert.match(r.text, /Disco Night \(featured\): 143 views, 12 clicks through to your tickets or website, 20 tickets through us \(17 scanned at the door\)/)
  assert.match(r.text, /Promoter plan/)
})

test('several events, promoter plan already: no upsell; nothing to send for none', () => {
  const r = buildOrganiserReport({ name: null, promoter: true, site }, [
    { title: 'A', slug: 'a', views: 1, clicks: 0, tickets: 0, checkedIn: 0, featured: false },
    { title: 'B', slug: 'b', views: 4, clicks: 1, tickets: 0, checkedIn: 0, featured: false },
  ])!
  assert.equal(r.subject, 'Your 2 events: 5 views on TheShowFinder')
  assert.match(r.text, /^Hi there,/)
  assert.match(r.text, /- A: 1 view\n- B: 4 views, 1 click/)
  assert.doesNotMatch(r.text, /Promoter plan/)
  assert.equal(buildOrganiserReport({ name: 'x', promoter: false, site }, []), null)
})
