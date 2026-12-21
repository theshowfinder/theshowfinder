import { test } from 'node:test'
import assert from 'node:assert/strict'
import { glanceFacts, shortAge } from './glanceFacts.ts'

const base = { start: null, doors: null, finish: null, support: null, age: null, station: null, sellers: 1, soldOut: false }

test('only facts we hold', () => {
  assert.deepEqual(glanceFacts(base), [])
  const f = glanceFacts({ ...base, start: '20:00', doors: '19:00', support: ['Eddie And The Getaway'], age: 'The listing says this event is 14+ only.', station: 'Leeds station (0.6 miles)', sellers: 3 })
  assert.deepEqual(f.map(x => x.text), ['Doors 19:00 · Starts 20:00', 'With Eddie And The Getaway', '14+ only', 'Leeds station (0.6 miles)', '3 sellers compared'])
  assert.equal(glanceFacts({ ...base, soldOut: true })[0].text, 'Sold out at the box office')
})

test('short age', () => {
  assert.equal(shortAge('The listing says: "Strictly over 18s only."'), 'Over 18s')
  assert.equal(shortAge('The listing says: "Over 16s. Under-18s must be accompanied by an adult."'), 'Age limits apply')
  assert.equal(shortAge('Age restrictions are enforced at this event. Check the ticket terms before you buy.'), 'Age limits apply')
  assert.equal(shortAge(null), null)
})
