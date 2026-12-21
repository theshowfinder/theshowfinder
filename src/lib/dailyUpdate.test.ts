import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDailyEmail, dailySubject, nearFirst, saleWhen, ukDayKey, isUkMonday, hasAnyContent, type DailyContent } from './dailyUpdate.ts'

const base = (over: Partial<DailyContent> = {}): DailyContent => ({
  email: 'a@b.com', city: 'Birmingham', sales: [], newDates: [], news: [], picks: [], picksTitle: 'This week in Birmingham', onSaleWeek: [], weekly: false, ...over,
})
const show = (id: string, city: string, start: string) => ({ id, slug: `s-${id}`, title: `Show ${id}`, startISO: start, venueName: 'Hall', city })

test('a tour: their city first, three dates, the rest counted (We Saw That, 36 dates, 11 Dec 2026)', () => {
  const tour = Array.from({ length: 36 }, (_, i) => show(String(i), i === 30 ? 'Birmingham' : 'Elsewhere', `2027-0${1 + (i % 9)}-10T19:00:00Z`))
  const r = nearFirst(tour, 'Birmingham')
  assert.equal(r.shows.length, 3)
  assert.equal(r.shows[0].city, 'Birmingham')
  assert.equal(r.more, 33)
})

test('sale timing reads naturally', () => {
  const now = new Date('2026-12-17T07:10:00Z')
  assert.equal(saleWhen('2026-12-17T10:00:00Z', now), 'today at 10:00')
  assert.equal(saleWhen('2026-12-18T09:00:00Z', now), 'tomorrow at 09:00')
  assert.equal(saleWhen('2026-12-17T06:00:00Z', now), 'now')
})

test('London day and Monday', () => {
  assert.equal(ukDayKey(new Date('2026-12-21T23:30:00Z')), '2026-12-21')
  assert.equal(isUkMonday(new Date('2026-12-21T07:00:00Z')), true)
  assert.equal(isUkMonday(new Date('2026-12-22T07:00:00Z')), false)
})

test('subject leads with what matters most', () => {
  const now = new Date('2026-12-17T07:10:00Z')
  const sale = { eventId: 'e', slug: 'x', title: 'Dynamo', kind: 'onsale' as const, atISO: '2026-12-17T10:00:00Z', venueName: 'Arena', city: 'Leeds', more: 4, artistName: 'Dynamo', artistSlug: 'dynamo' }
  assert.equal(dailySubject(base({ sales: [sale] }), now), 'On sale today at 10:00: Dynamo')
  assert.equal(dailySubject(base({ newDates: [{ kind: 'artist', name: 'We Saw That', slug: 'w', shows: [], more: 0 }] })), 'New dates: We Saw That')
  assert.equal(dailySubject(base({ picks: [show('1', 'Birmingham', '2026-12-18T19:00:00Z')] })), 'This week in Birmingham: Show 1')
})

test('the email lists sales, new dates and picks with unsubscribe and weekly links, and nothing when there is nothing', () => {
  const c = base({
    newDates: [{ kind: 'artist', name: 'We Saw That', slug: 'we-saw-that', shows: [show('1', 'Birmingham', '2027-02-01T19:00:00Z')], more: 35 }],
    picks: [{ ...show('2', 'Birmingham', '2026-12-18T19:00:00Z'), imageUrl: 'https://img/x.jpg' }],
  })
  const m = buildDailyEmail(c, { unsubscribe: 'https://u', weekly: 'https://w' })
  assert.match(m.html, /See all 36 dates/)
  assert.match(m.html, /Get it once a week instead/)
  assert.match(m.html, /https:\/\/u/)
  assert.match(m.text, /NEW: WE SAW THAT/)
  assert.equal(hasAnyContent(base()), false)
  assert.equal(buildDailyEmail(base({ weekly: true, picks: c.picks }), { unsubscribe: 'u', weekly: 'w' }).html.includes('once a week instead'), false)
})

test('picks on their own only go on Mondays and Thursdays (21 Dec 2026)', async () => {
  const { worthSending } = await import('./dailyUpdate.ts')
  const picksOnly = { email: 'a@b.c', city: 'Bath', weekly: false, sales: [], newDates: [], news: [], picks: [{ id: '1' }], picksTitle: 'x', onSaleWeek: [] } as never
  assert.equal(worthSending(picksOnly, new Date('2026-12-21T07:10:00Z')), true)    // Monday
  assert.equal(worthSending(picksOnly, new Date('2026-12-22T07:10:00Z')), false)   // Tuesday
  assert.equal(worthSending(picksOnly, new Date('2026-12-24T07:10:00Z')), true)    // Thursday
  const withNews = { ...(picksOnly as object), news: [{ id: 'n', slug: 's', headline: 'h', label: 'l' }] } as never
  assert.equal(worthSending(withNews, new Date('2026-12-22T07:10:00Z')), true)
})
