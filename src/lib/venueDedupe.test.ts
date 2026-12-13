import test from 'node:test'
import assert from 'node:assert/strict'
import { venueNameVariants, sameVenueVerdict, keepFirst, venuePairs } from './venueDedupe.ts'

const v = (id: string, name: string, city: string, extra: Record<string, unknown> = {}) => ({ id, name, city, ...extra })

test('name variants: bracketed other name, comma address; room brackets ignored', () => {
  assert.deepEqual(venueNameVariants('M&S Bank Arena (Liverpool Echo Arena)').sort(), ['Liverpool Echo Arena', 'M&S Bank Arena', 'M&S Bank Arena (Liverpool Echo Arena)'].sort())
  assert.ok(venueNameVariants('OVO Hydro (formerly The SSE Hydro)').includes('The SSE Hydro'))
  assert.deepEqual(venueNameVariants('Loughborough Town Hall (Victoria Room)'), ['Loughborough Town Hall (Victoria Room)'])
  assert.ok(venueNameVariants('Drummonds, 1 Belmont Street, Aberdeen, AB10 1JR').includes('Drummonds'))
})

test('same building, differently written: merged', () => {
  assert.equal(sameVenueVerdict(v('1', 'M&S Bank Arena (Liverpool Echo Arena)', 'Liverpool'), v('2', 'M&S Bank Arena Liverpool', 'Liverpool')), 'same')
  assert.equal(sameVenueVerdict(v('1', 'Hare and Hounds', 'Birmingham'), v('2', 'Hare & Hounds', 'Birmingham')), 'same')
  assert.equal(sameVenueVerdict(v('1', 'The OVO Hydro', 'Glasgow'), v('2', 'OVO Hydro', 'Glasgow')), 'same')
  assert.equal(sameVenueVerdict(v('1', 'Junction, Cambridge', 'Cambridge'), v('2', 'Cambridge Junction', 'Cambridge')), 'same')
})

test('rooms and neighbours are never merged automatically', () => {
  const near = { postcode: 'S1 2JA', lat: 53.38, lng: -1.47 }
  assert.equal(sameVenueVerdict(v('1', 'Sheffield City Hall', 'Sheffield', near), v('2', 'Sheffield City Hall Ballroom', 'Sheffield', near)), 'maybe')
  assert.equal(sameVenueVerdict(v('1', 'O2 Academy Liverpool', 'Liverpool'), v('2', 'O2 Academy 2 Liverpool', 'Liverpool')), null)
  assert.equal(sameVenueVerdict(v('1', 'Loughborough Town Hall', 'Loughborough'), v('2', 'Loughborough Town Hall (Victoria Room)', 'Loughborough')), null)
  assert.equal(sameVenueVerdict(v('1', 'Gielgud Theatre', 'London', near), v('2', 'Lyric Theatre', 'London', near)), 'maybe')
})

test('different cities or different postcode districts are two places', () => {
  assert.equal(sameVenueVerdict(v('1', 'The Globe', 'Cardiff'), v('2', 'The Globe', 'London')), null)
  assert.equal(sameVenueVerdict(v('1', 'The Globe', 'London', { postcode: 'SE1 9DT' }), v('2', 'The Globe', 'London', { postcode: 'N1 7AA' })), null)
})

test('saved aliases count as names', () => {
  assert.equal(sameVenueVerdict(v('1', 'Utilita Arena Cardiff', 'Cardiff', { aliases: ['Cardiff International Arena'] }), v('2', 'Cardiff International Arena', 'Cardiff')), 'same')
})

test('keep the Ticketmaster record, then the busier one', () => {
  assert.equal(keepFirst({ id: 'a', upcoming: 50 }, { id: 'b', ticketmaster_id: 'KovZ', upcoming: 1 })[0].id, 'b')
  assert.equal(keepFirst({ id: 'a', upcoming: 5 }, { id: 'b', upcoming: 9 })[0].id, 'b')
})

test('pairs are only looked for inside a city', () => {
  const out = venuePairs([v('1', 'Hare & Hounds', 'Birmingham'), v('2', 'Hare and Hounds', 'Birmingham'), v('3', 'Hare and Hounds', 'Worthing')])
  assert.deepEqual(out.map(p => [p.a.id, p.b.id, p.verdict]), [['1', '2', 'same']])
})
