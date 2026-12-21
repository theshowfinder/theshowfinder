import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nearestStations, stationLabel, type StationRow } from './nearestStations.ts'

const ST: StationRow[] = [
  ['Leeds', 'Rail', 53.79563, -1.54803],
  ['Bradford Interchange', 'Rail', 53.79119, -1.74968],
  ['London Bridge', 'Rail', 51.50502, -0.08609],
  ['London Bridge', 'Underground', 51.50572, -0.08887],
]

test('nearest rail and local stop', () => {
  // First Direct Arena, Leeds: about 0.9 km from Leeds station.
  const leeds = nearestStations(53.8031, -1.5430, ST)
  assert.equal(leeds.length, 1)
  assert.equal(leeds[0].name, 'Leeds')
  assert.match(stationLabel(leeds[0]), /^Leeds station \(0\.\d miles\)$/)
  const lb = nearestStations(51.5045, -0.0865, ST)
  assert.deepEqual(lb.map(s => s.type), ['Rail', 'Underground'])
  assert.equal(stationLabel(lb[1]).startsWith('London Bridge Underground'), true)
  assert.deepEqual(nearestStations(55.0, -4.0, ST), [])
  assert.deepEqual(nearestStations(null, null, ST), [])
})
