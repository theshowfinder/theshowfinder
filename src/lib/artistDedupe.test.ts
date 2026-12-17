import { test } from 'node:test'
import assert from 'node:assert/strict'
import { artistKey, artistGroups, type ArtistLike } from './artistDedupe.ts'

const a = (id: string, name: string, over: Partial<ArtistLike> = {}): ArtistLike => ({ id, name, ticketmaster_id: null, image_url: null, bio: null, created_at: '2026-01-01', not_same_as: [], upcoming: 0, ...over })

test('names that are the same act', () => {
  assert.equal(artistKey('The Australian Pink Floyd Show'), artistKey('Australian Pink Floyd Show'))
  assert.equal(artistKey('Jools Holland & His Rhythm & Blues Orchestra'), artistKey('Jools Holland and His Rhythm and Blues Orchestra'))
  assert.equal(artistKey("Hear'Say"), artistKey('Hearsay'))
  assert.equal(artistKey('James B. Partridge'), artistKey('James B Partridge'))
  assert.equal(artistKey('Gabrielle.'), artistKey('Gabrielle'))
})

test('a tribute spelt differently is not the act', () => {
  assert.notEqual(artistKey('Oas-Is'), artistKey('Oasis'))
})

test('auto-merge only with at most one Ticketmaster id; keep the one with most shows', () => {
  const g = artistGroups([a('1', 'Jimmy Carr', { upcoming: 1 }), a('2', 'Jimmy Carr', { upcoming: 165, ticketmaster_id: 'K1' })])
  assert.equal(g.length, 1)
  assert.equal(g[0].keep.id, '2')
  assert.equal(g[0].auto, true)
  const two = artistGroups([a('3', 'Paul Smith', { ticketmaster_id: 'K2', upcoming: 9 }), a('4', 'Paul Smith', { ticketmaster_id: 'K3', upcoming: 16 })])
  assert.equal(two[0].auto, false)
})

test('a pair marked different stays apart', () => {
  assert.equal(artistGroups([a('5', 'Nevermore', { not_same_as: ['6'] }), a('6', 'Nevermore')]).length, 0)
})
