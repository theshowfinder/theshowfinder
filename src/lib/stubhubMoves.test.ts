import test from 'node:test'
import assert from 'node:assert/strict'
import { stubhubEventId } from './stubhubMoves.ts'

test('event id from a StubHub url or our slug', () => {
  assert.equal(stubhubEventId('https://www.stubhub.co.uk/x-tickets-anfield-16-12-2026/event/107678728/'), '107678728')
  assert.equal(stubhubEventId('liverpool-fc-vs-afc-bournemouth-2026-12-15-liverpool-sh107678728'), '107678728')
  assert.equal(stubhubEventId('the-bohemians-055471da'), null)
})
