import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildNowEmail, groupNowByEmail, releasedJustNow, type NowItem } from './onsaleNowEmail.ts'
import { presaleLine, otherDatesLine } from './reminderEmail.ts'

const base: NowItem = { reminderId: 'r1', email: 'A@x.com', kind: 'onsale', title: 'W*nkernomics: HARD STOP', slug: 'wank-oxford', venueName: 'New Theatre', city: 'Oxford', ticketsUrl: null, artistName: 'Wankernomics', artistSlug: 'wankernomics-Z917j6_f', otherDates: 25 }

test('on sale now: subject, button and the rest of the tour', () => {
  const m = buildNowEmail([base])
  assert.equal(m.subject, 'On sale now: W*nkernomics: HARD STOP')
  assert.match(m.text, /Plus 25 more Wankernomics dates: https:\/\/www\.theshowfinder\.com\/artists\/wankernomics-Z917j6_f/)
  assert.match(m.html, /Get tickets now/)
  assert.match(m.text, /add-to-phone/)
})

test('presale email explains codes and gives the general sale date', () => {
  const m = buildNowEmail([{ ...base, kind: 'presale', presaleName: 'Artist presale', onsaleISO: '2026-12-05T10:00:00Z', otherDates: 0 }])
  assert.equal(m.subject, 'Presale open now: W*nkernomics: HARD STOP')
  assert.match(m.text, /need a code or sign-up/)
  assert.match(m.text, /General sale: /)
})

test('grouping and the send window', () => {
  assert.equal(groupNowByEmail([base, { ...base, reminderId: 'r2', email: 'a@x.com ' }]).length, 1)
  const now = Date.parse('2026-12-03T10:05:00Z')
  assert.ok(releasedJustNow('2026-12-03T10:00:00Z', now))
  assert.ok(!releasedJustNow('2026-12-03T10:10:00Z', now))
  assert.ok(!releasedJustNow('2026-12-03T05:00:00Z', now))
})

test('morning reminder lines: presale only when it is still ahead of general sale', () => {
  const r = { id: '1', email: 'a', title: 't', slug: 's', onsaleISO: '2026-12-05T10:00:00Z', venueName: null, city: null }
  const now = Date.parse('2026-12-03T07:00:00Z')
  assert.match(presaleLine({ ...r, presaleISO: '2026-12-04T10:00:00Z', presaleName: 'O2 Priority' }, now)!, /^Presale \(O2 Priority\): /)
  assert.equal(presaleLine({ ...r, presaleISO: '2026-12-06T10:00:00Z' }, now), null)
  assert.equal(otherDatesLine({ ...r, otherDates: 0, artistSlug: 'x' }), null)
  assert.match(otherDatesLine({ ...r, otherDates: 3, artistSlug: 'x', artistName: 'Band' })!, /Plus 3 more Band dates/)
})
