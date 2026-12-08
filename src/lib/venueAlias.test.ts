import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { venueRecordKey, pickSameVenue } from './venueAlias.ts'

describe('venue records', () => {
  test('the town, "The" and punctuation do not make a new venue', () => {
    assert.equal(venueRecordKey('Manchester The Deaf Institute.', 'Manchester'), venueRecordKey('The Deaf Institute', 'Manchester'))
    assert.equal(venueRecordKey('Chalk, Brighton', 'Brighton'), venueRecordKey('Chalk', 'Brighton'))
    assert.equal(venueRecordKey('Theatre Royal - Brighton', 'Brighton'), venueRecordKey('Theatre Royal', 'Brighton'))
  })
  test('rooms stay separate venues', () => {
    assert.notEqual(venueRecordKey('Academy 2', 'Manchester'), venueRecordKey('Manchester Academy', 'Manchester'))
    assert.notEqual(venueRecordKey('Cluny 2', 'Newcastle'), venueRecordKey('The Cluny', 'Newcastle'))
  })
  test('an existing record is reused, unless its postcode says it is elsewhere', () => {
    const rows = [{ id: 'a', name: 'The Bodega, Nottingham', postcode: 'NG1 2ED' }, { id: 'b', name: 'Rock City', postcode: 'NG1 4GH' }]
    assert.equal(pickSameVenue(rows, 'The Bodega', 'Nottingham', null)?.id, 'a')
    assert.equal(pickSameVenue(rows, 'The Bodega', 'Nottingham', 'NG1 2ED')?.id, 'a')
    assert.equal(pickSameVenue(rows, 'The Bodega', 'Nottingham', 'NG7 1AA'), null)
    assert.equal(pickSameVenue(rows, 'Bodega Social', 'Nottingham', null), null)
  })
})
