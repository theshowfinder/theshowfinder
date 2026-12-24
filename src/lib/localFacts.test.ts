import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quotedSubtitles, staleSubtitle, timeFromBookingPage } from './localFacts.ts'

const ld = (...objs: object[]) => objs.map(o => `<script type="application/ld+json">${JSON.stringify(o)}</script>`).join('')

test('a date-only listing takes the start time its booking page states for the same show and day', () => {
  const html = ld({ '@type': 'MusicEvent', name: 'The Music of Zimmer vs Williams', startDate: '2026-12-27T15:00:00+00:00' })
  assert.equal(timeFromBookingPage(html, 'The Music of Zimmer vs Williams', '2026-12-27'), '2026-12-27T15:00:00.000Z')
})

test('no guessing: another day, no time, another show, or two different times give nothing', () => {
  assert.equal(timeFromBookingPage(ld({ '@type': 'Event', name: 'Zimmer vs Williams', startDate: '2026-12-28T15:00:00+00:00' }), 'The Music of Zimmer vs Williams', '2026-12-27'), null)
  assert.equal(timeFromBookingPage(ld({ '@type': 'Event', name: 'Zimmer vs Williams', startDate: '2026-12-27' }), 'The Music of Zimmer vs Williams', '2026-12-27'), null)
  assert.equal(timeFromBookingPage(ld({ '@type': 'Event', name: 'Carols by Candlelight', startDate: '2026-12-27T19:30:00+00:00' }), 'The Music of Zimmer vs Williams', '2026-12-27'), null)
  const two = ld({ '@type': 'Event', name: 'Zimmer vs Williams', startDate: '2026-12-27T15:00:00+00:00' }, { '@type': 'Event', name: 'Zimmer vs Williams', startDate: '2026-12-27T19:30:00+00:00' })
  assert.equal(timeFromBookingPage(two, 'The Music of Zimmer vs Williams', '2026-12-27'), null, 'matinee and evening: the listing cannot say which')
  assert.equal(timeFromBookingPage('<html></html>', 'X', '2026-12-27'), null)
})

test('a description describing another production of the act is caught', () => {
  const d = 'Nickelodeon and VStar Entertainment Group present PAW Patrol Live! “The Great Pirate Adventure.” This action-packed show...'
  assert.deepEqual(quotedSubtitles(d), ['The Great Pirate Adventure'])
  assert.equal(staleSubtitle(d, 'PAW Patrol Live!', ['Paw Patrol Live! Heroes Unite', 'Paw Patrol - Venue Premium Tickets']), 'The Great Pirate Adventure')
  assert.equal(staleSubtitle(d, 'PAW Patrol Live!', ['PAW Patrol Live! The Great Pirate Adventure']), null, 'a seller sells that production')
  assert.equal(staleSubtitle(d, 'PAW Patrol Live!', []), null, 'nothing to compare with: left alone')
  assert.equal(staleSubtitle('A lovely “family” show.', 'Panto', ['Panto: Aladdin']), null, 'a quoted ordinary word is not a subtitle')
  assert.equal(staleSubtitle('Brothers "I survived by accident. I remember by choice." 21st March, 2003.', 'Brothers', ['bROTHERS iN bAND the dIRE sTRAITS Tribute Show']), null, 'a quoted line and a different act')
  assert.equal(staleSubtitle('Hamza Yassin takes to the stage for his tour “My Life Behind the Lens”.', 'Hamza Yassin', ['Hamza Yassin - My Life Behind the Lens']), null)
  assert.equal(staleSubtitle('Join us for Cinderella. Sing along to “Bibbidi Bobbidi Boo” with the cast!', 'Cinderella', ['Cinderella - The Pantomime', 'Cinderella - Venue Premium Tickets']), null, 'a song quoted in the text is not the production name, and seller labels are not subtitles')
})
