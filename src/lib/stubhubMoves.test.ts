import test from 'node:test'
import assert from 'node:assert/strict'
import { stubhubEventId, planStubHubMove } from './stubhubMoves.ts'

test('event id from a StubHub url or our slug', () => {
  assert.equal(stubhubEventId('https://www.stubhub.co.uk/x-tickets-anfield-16-12-2026/event/107678728/'), '107678728')
  assert.equal(stubhubEventId('liverpool-fc-vs-afc-bournemouth-2026-12-15-liverpool-sh107678728'), '107678728')
  assert.equal(stubhubEventId('the-bohemians-055471da'), null)
})

test('a moved fixture is moved, or folded into the page that already has the new date', () => {
  const e = { id: 'ours', start_date: '2026-12-15T15:00:00Z', source_url: 'https://www.stubhub.co.uk/a-15-12-2026/event/1/' }
  const moved = { url: 'https://www.stubhub.co.uk/a-16-12-2026/event/1/', event_date: '2026-12-16', event_time: '20:00', matched_event_id: null }
  assert.deepEqual(planStubHubMove(e, moved), { kind: 'move', start: '2026-12-16T20:00:00.000Z', url: moved.url })
  assert.deepEqual(planStubHubMove(e, { ...moved, matched_event_id: 'other' }), { kind: 'merge', into: 'other' })
  assert.deepEqual(planStubHubMove(e, { ...moved, matched_event_id: 'ours' }), { kind: 'move', start: '2026-12-16T20:00:00.000Z', url: moved.url })
  // summer date: London time, not UTC
  assert.deepEqual(planStubHubMove(e, { ...moved, event_date: '2027-06-11', event_time: '19:00' }), { kind: 'move', start: '2027-06-11T18:00:00.000Z', url: moved.url })
  assert.equal(planStubHubMove(e, { ...moved, url: e.source_url }), null)
  assert.equal(planStubHubMove(e, undefined), null)
})
