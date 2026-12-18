import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isFootballMatch, toStubHubIe, looksLikeFootballFixture } from './stubhubDomain.ts'

test('UK football matches go to stubhub.ie; packages and everything else stay', () => {
  assert.equal(isFootballMatch(['Sports', 'Football', 'Premier League'], 'Arsenal FC vs Manchester United'), true)
  assert.equal(isFootballMatch(['Sports', 'Football'], 'Manchester City FC vs Arsenal FC (VIP & Premium Hospitality)'), false)
  assert.equal(isFootballMatch(['Sports', 'Darts'], 'World Darts Championship'), false)
  assert.equal(toStubHubIe('https://www.stubhub.co.uk/arsenal-fc-vs-manchester-united-tickets-emirates-stadium-20-12-2026/event/107295109/'),
    'https://www.stubhub.ie/arsenal-fc-vs-manchester-united-tickets-emirates-stadium-20-12-2026/event/107295109/')
  assert.equal(toStubHubIe('https://www.stubhub.co.uk/find/s/?q=Arsenal'), 'https://www.stubhub.ie/find/s/?q=Arsenal')
  assert.equal(toStubHubIe('https://example.com/x'), 'https://example.com/x')
})

test('football fixtures by title, not rugby league or other sports', () => {
  assert.equal(looksLikeFootballFixture('sports', 'Arsenal vs Manchester United'), true)
  assert.equal(looksLikeFootballFixture('sports', 'Luton Town V Cambridge United'), true)
  assert.equal(looksLikeFootballFixture('sports', 'Warrington Wolves v Hull KR'), false)
  assert.equal(looksLikeFootballFixture('sports', 'Dragons RFC V Aviron Bayonnais'), false)
  assert.equal(looksLikeFootballFixture('concert', 'Band vs Band'), false)
})
