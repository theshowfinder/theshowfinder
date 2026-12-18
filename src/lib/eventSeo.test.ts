import test from 'node:test'
import assert from 'node:assert/strict'
import { eventSeoTitle, eventSeoDescription } from './eventSeo.ts'

const jalen = { title: 'Jalen Ngonda', venueStr: 'O2 Academy Brixton, London', venueName: 'O2 Academy Brixton', shortDate: '14 Nov 2026', daysAway: 3, category: 'concert' }

test('titles promise only what the page has', () => {
  assert.equal(eventSeoTitle({ ...jalen, hasStart: true }), 'Jalen Ngonda: Start Time & Tickets – 14 Nov 2026')
  assert.equal(eventSeoTitle({ ...jalen, hasStart: true, hasActTimes: true }), 'Jalen Ngonda: Set Times & Tickets – 14 Nov 2026')
  assert.equal(eventSeoTitle({ ...jalen }), 'Jalen Ngonda at O2 Academy Brixton, London – 14 Nov 2026'.length <= 54 ? 'Jalen Ngonda at O2 Academy Brixton, London – 14 Nov 2026' : 'Jalen Ngonda at O2 Academy Brixton – 14 Nov 2026')
  assert.equal(eventSeoTitle({ title: 'Westlife', venueStr: 'SSE Arena, Belfast', shortDate: '20 Jun 2027', daysAway: 220, hasStart: true }), 'Westlife at SSE Arena, Belfast – 20 Jun 2027')
  const long = eventSeoTitle({ title: 'A Very Long Tour Name That Goes On And On Forever', venueStr: 'Some Venue, Leeds', venueName: 'Some Venue', shortDate: '1 Dec 2026', daysAway: 5, hasStart: true })
  assert.ok(long.length <= 60 || long.startsWith('A Very Long Tour Name That Goes On And On Forever at'), long)
})

test('no times label on football, theatre or family shows', () => {
  const a = { title: 'Crystal Palace vs Bournemouth', venueStr: 'Selhurst Park, London', venueName: 'Selhurst Park', shortDate: '30 Dec 2026', daysAway: 12, hasStart: true, hasActTimes: true }
  assert.doesNotMatch(eventSeoTitle({ ...a, category: 'sports' }), /Set Times|Start Time/)
})

test('description: the facts we hold, no set-times promise without them', () => {
  const d = eventSeoDescription({ title: 'Jalen Ngonda', venueName: 'O2 Academy Brixton', city: 'London', dateStr: 'Saturday 14 November 2026', doors: '19:00', start: '20:00', finish: '23:00', support: ['Ally Brown'] })
  assert.ok(d.startsWith('Jalen Ngonda at O2 Academy Brixton, London on Saturday 14 November 2026. Doors 19:00, show 20:00. Finishes by 23:00. With Ally Brown.'), d)
  assert.doesNotMatch(d, /Set times/)
  assert.ok(d.length <= 158)
  assert.match(eventSeoDescription({ title: 'X', venueName: 'Y', city: 'Leeds', dateStr: 'Friday 4 December 2026', doors: null, start: '20:00', hasActTimes: true }), /Set times and tickets/)
  const plain = eventSeoDescription({ title: 'Panto', venueName: 'Leeds Grand Theatre', city: 'Leeds', dateStr: 'Friday 4 December 2026', doors: null, start: null })
  assert.equal(plain, 'Panto at Leeds Grand Theatre on Friday 4 December 2026. Tickets from official sellers.')
})
