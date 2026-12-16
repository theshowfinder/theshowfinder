import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isFestiveSeason, onePerShow } from './festive.ts'
import { isFestiveShow } from './citySeasonSeo.ts'

test('festive season is on from 14 to 28 Dec (London days) and off either side', () => {
  assert.equal(isFestiveSeason(new Date('2026-12-16T12:00:00Z')), true)
  assert.equal(isFestiveSeason(new Date('2026-12-28T23:30:00Z')), true)   // 23:30 London, still the 28th
  assert.equal(isFestiveSeason(new Date('2026-12-29T00:30:00Z')), false)
  assert.equal(isFestiveSeason(new Date('2026-12-13T23:59:00Z')), false)
})

test('one card per show across its performances', () => {
  const rows = [
    { title: 'Cinderella', venue_id: 'a' }, { title: 'Cinderella', venue_id: 'a' },
    { title: 'Cinderella - Relaxed Performance', venue_id: 'a' }, { title: 'Cinderella', venue_id: 'b' },
  ]
  assert.deepEqual(onePerShow(rows).map(r => r.venue_id), ['a', 'b'])
})

test('festive shows: Christmas, pantos, NYE', () => {
  for (const [title, category] of [['Cinderella', 'theatre'], ['The Nutcracker', 'theatre'], ['Christmas Carols by Candlelight', 'music'], ['Elf the Musical', 'theatre'], ["New Year's Eve Party", 'music'], ['Hogmanay Live', 'music']])
    assert.equal(isFestiveShow({ title, category }), true, title)
  for (const [title, category] of [['Jack Whitehall: Bad Influence', 'comedy'], ['Self Esteem', 'music'], ['Robin Hood', 'film'], ['Cinderella - Ballet', 'theatre']])
    assert.equal(isFestiveShow({ title, category }), false, title)
})
