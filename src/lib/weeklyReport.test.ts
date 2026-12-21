import { test } from 'node:test'
import assert from 'node:assert/strict'
import { weeklyReport, countSitemap, type WeeklyNumbers } from './weeklyReport.ts'

const week = (events: number, clicks: number): WeeklyNumbers => ({
  sitemap: { events, venues: 2860, artists: 3454, cities: 750, news: 222, total: events + 7286 }, liveShows: 48000,
  ticketClicks: clicks, ticketClicksBy: [['Ticketmaster', clicks]], pageViews: 1674,
  subscribers: { active: 96, joined: 4, left: 1, emailsSent: 300 },
  accuracy: { duplicate_listings: 0, stale_price: 35 }, failedJobs: [],
})

test('report compares with last week', () => {
  const r = weeklyReport(week(10626, 160), week(6719, 144), '28 Dec 2026')
  assert.match(r.subject, /10,626 shows/)
  assert.match(r.subject, /up on last week/)
  assert.ok(r.lines.some(l => l.includes('Shows 10,626 (up 3,907, +58% on last week)')))
  assert.ok(r.lines.some(l => l.includes('35 prices not re-checked')))
  assert.ok(!r.lines.some(l => l.includes('shows listed twice')))
  assert.ok(r.lines.includes('  Every scheduled job ran without failing this week.'))
  assert.match(weeklyReport(week(1, 1), null, 'x').subject, /first report/)
})

test('sitemap counts', () => {
  const xml = '<urlset><url><loc>https://www.theshowfinder.com/events/a</loc></url><url><loc>https://www.theshowfinder.com/venues/b</loc></url><url><loc>https://www.theshowfinder.com/</loc></url></urlset>'
  assert.deepEqual(countSitemap(xml), { events: 1, venues: 1, artists: 0, cities: 0, news: 0, total: 3 })
})
