import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseFinishTime, parseActTimes } from './showTimes.ts'

test('finish time from curfew lines', () => {
  assert.equal(parseFinishTime('Doors 18:30 Show 19:30 Curfew 22:00', '19:30'), '22:00')
  assert.equal(parseFinishTime('Door Time: 18:30 Show Time: 19:30 Curfew Time: 23:00', '19:30'), '23:00')
  assert.equal(parseFinishTime('Doors open at 19:30. The event ends at 22:30.', '19:30'), '22:30')
  assert.equal(parseFinishTime('Curfew 10.30pm', '19:00'), '22:30')
  assert.equal(parseFinishTime('Curfew: 19:15', '17:30'), '19:15')
  assert.equal(parseFinishTime('No curfew mentioned', '19:30'), null)
  assert.equal(parseFinishTime('Over 16s only with a curfew at 22:30', '20:00'), '22:30')
})

test('act times only when the listing says them', () => {
  assert.deepEqual(parseActTimes('Doors open at 19:30. Support Spinors starts at 20:00; Britallica starts at 20:30. The event ends at 22:30.', '19:30'),
    [{ act: 'Spinors', time: '20:00' }, { act: 'Britallica', time: '20:30' }])
  assert.deepEqual(parseActTimes('Gates open at 3.30pm and first act is on stage at 4.30pm.', '15:30'), [])
  assert.deepEqual(parseActTimes('Doors 18:30 Show 19:30 Curfew 22:00', '19:30'), [])
})
