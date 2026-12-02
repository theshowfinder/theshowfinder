import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWeekendEmail, weekendWindow } from './weekendEmail.ts'

test('Thursday run covers the coming Friday to Monday', () => {
  const w = weekendWindow(new Date('2026-12-03T16:00:00Z')) // Thursday
  assert.equal(w.key, '2026-12-04')
  assert.equal(w.to.slice(0, 10), '2026-12-07')
})

test('needs at least two shows; subject names the first', () => {
  const s = { title: 'Comedy Night', slug: 'c', start: '2026-12-05T19:30:00Z', venue: 'The Glee', priceFrom: 12, featured: true, image: null }
  assert.equal(buildWeekendEmail('Birmingham', [s], 'u'), null)
  const m = buildWeekendEmail('Birmingham', [s, { ...s, title: 'Gig', slug: 'g', featured: false }], 'https://u')!
  assert.equal(m.subject, 'This weekend in Birmingham: Comedy Night + 1 more with tickets')
  assert.match(m.text, /from £12/)
  assert.match(m.html, /Unsubscribe/)
})
