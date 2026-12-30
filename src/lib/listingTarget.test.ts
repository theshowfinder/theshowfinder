import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hiddenTwinId, openListing, sameRunSlug, type ListingRow } from './listingTarget.ts'
import { eventPageIndexable, venueHasFacts } from './pageValue.ts'

const soon = new Date(Date.now() + 30 * 86_400_000).toISOString(), gone = new Date(Date.now() - 30 * 86_400_000).toISOString()
const row = (id: string, o: Partial<ListingRow> = {}): ListingRow => ({ id, slug: `show-${id}`, title: 'Show', status: 'upcoming', start_date: soon, merged_into: null, hidden: false, twin: null, ...o })
const opens = async (id: string, ...rows: ListingRow[]) => (await openListing(id, x => rows.find(r => r.id === x) ?? null))?.id ?? null

test('a live listing opens itself; a missing, cancelled, past, hidden or add-on one opens nothing', async () => {
  assert.equal(await opens('a', row('a')), 'a')
  assert.equal(await opens('x'), null)
  for (const o of [{ status: 'cancelled' }, { status: 'postponed' }, { start_date: gone }, { hidden: true }, { title: 'Lytham Festival 2027 - Transport' }]) assert.equal(await opens('a', row('a', o)), null, JSON.stringify(o))
})
test('merged and hidden copies lead straight to the last page in the chain', async () => {
  assert.equal(await opens('a', row('a', { merged_into: 'b' }), row('b', { merged_into: 'c' }), row('c')), 'c')
  assert.equal(await opens('a', row('a', { hidden: true, twin: 'b' }), row('b', { merged_into: 'c' }), row('c')), 'c')
})
test('merged into a listing that no longer opens: the copy stands on its own', async () => {
  assert.equal(await opens('a', row('a', { merged_into: 'b' }), row('b', { status: 'cancelled' })), 'a')
  assert.equal(await opens('a', row('a', { merged_into: 'b' }), row('b', { start_date: gone })), 'a')
})
test('listings that point at each other never loop: the one that is not hidden opens', async () => {
  const a = row('a', { hidden: true, twin: 'b' }), b = row('b', { merged_into: 'a' })
  assert.equal(await opens('a', a, b), 'b')
  assert.equal(await opens('b', a, b), 'b')
})
test('the grouped listing was merged back into this one: this page is the one that opens', async () => {
  assert.equal(await opens('main', row('copy'), row('main', { merged_into: 'copy' })), 'copy')
})
test('hiddenTwinId reads the listing kept from the reason', () => {
  assert.equal(hiddenTwinId('Listed twice: same title, venue and start time as 3bd880d0-72bb-4b36-9503-525af47ae608'), '3bd880d0-72bb-4b36-9503-525af47ae608')
  assert.equal(hiddenTwinId('Not a show'), null); assert.equal(hiddenTwinId(null), null)
})
test('merged into each other: the same one opens from either side, and from a copy pointing at them', async () => {
  const a = row('a', { merged_into: 'b' }), b = row('b', { merged_into: 'a' }), c = row('c', { merged_into: 'b' })
  for (const from of ['a', 'b', 'c']) assert.equal(await opens(from, a, b, c), 'a')
  const x = row('x', { merged_into: 'y' }), y = row('y', { merged_into: 'z' }), z = row('z', { hidden: true, twin: 'x' })
  for (const from of ['x', 'y', 'z']) assert.equal(await opens(from, x, y, z), 'x', 'a ring of three, one hidden')
  assert.equal(await opens('p', row('p', { hidden: true, twin: 'q' }), row('q', { hidden: true, twin: 'p' })), null, 'both hidden: nothing opens')
  assert.equal(await opens('s', row('s', { merged_into: 's' })), 's', 'merged into itself')
})
test('a removed address: only entry to the place it names is evidence of what it was', () => {
  const at = (slug: string, title: string, venue: string | null) => ({ slug, title, venue: venue ? { name: venue } : null })
  const museum = (tail: string) => at(`twist-museum-peak-${tail}`, 'Twist Museum PEAK', 'Twist Museum')
  assert.equal(sameRunSlug('twist-museum-peak', [museum('AAAAAAAA'), museum('BBBBBBBB')]), 'twist-museum-peak-AAAAAAAA')
  assert.equal(sameRunSlug('twist-museum-peak', []), null)
  const band = (tail: string, venue: string | null) => at(`the-band-${tail}`, 'The Band', venue)
  assert.equal(sameRunSlug('the-band', [band('AAAAAAAA', 'Leeds Hall'), band('BBBBBBBB', 'York Hall')]), null, 'a tour')
  assert.equal(sameRunSlug('the-band', [band('AAAAAAAA', 'Leeds Hall'), band('BBBBBBBB', 'Leeds Hall')]), null, 'two nights left in Leeds: the removed one may have been York')
  assert.equal(sameRunSlug('the-band', [band('AAAAAAAA', null)]), null)
  assert.equal(sameRunSlug('leeds-hall-comedy', [at('leeds-hall-comedy-AAAAAAAA', 'Leeds Hall Comedy', 'Leeds Hall')]), null, 'names the place, but each night is its own show')
  assert.equal(sameRunSlug('madame-tussauds', [at('madame-tussauds-AAAAAAAA', 'Madame Tussauds', 'Madame Tussauds London')]), null, 'does not say which town')
  assert.equal(sameRunSlug('twist-museum', [at('twist-museum-peak-AAAAAAAA', 'Twist Museum PEAK', 'Twist Museum')]), null, 'a longer name is another listing')
})

test('the one index rule for event pages', () => {
  const e = { title: 'Show', status: 'upcoming', start_date: soon, source: null, category: 'concert', stubhub_url: 'https://s', stubhub_from: 50, otherDates: 2, venueFacts: true }
  const ok = { duplicate: false, earlierPerformances: 0 }
  assert.equal(eventPageIndexable(e, ok), true)
  assert.equal(eventPageIndexable({ ...e, stubhub_from: null }, ok), false, 'the StubHub price counts as a price')
  assert.equal(eventPageIndexable(e, { ...ok, duplicate: true }), false)
  assert.equal(eventPageIndexable(e, { ...ok, earlierPerformances: 5 }), false)
  assert.equal(eventPageIndexable({ ...e, status: 'cancelled' }, ok), false)
  assert.equal(eventPageIndexable({ ...e, start_date: gone }, ok), false)
  assert.equal(eventPageIndexable({ ...e, title: "Picnics - Doesn't Include Event Ticket" }, ok), false)
  assert.equal(venueHasFacts({ postcode: 'DE1', capacity: 10 }, false), true)
  assert.equal(venueHasFacts({ postcode: '', capacity: 10 }, true), false)
})
