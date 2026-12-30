import { test } from 'node:test'
import assert from 'node:assert/strict'
import { timeKind, timeLabel, isPremiumPackage } from './timeTruth.ts'

test('a time is the start only when we know it', () => {
  assert.equal(timeKind({ title: 'We Saw That', start: '18:30', doors: null }), 'listed')
  assert.equal(timeKind({ title: 'We Saw That', start: '19:30', doors: '18:30' }), 'start')
  assert.equal(timeKind({ title: 'PAW Patrol Live! - Venue Premium Tickets', start: '12:00', doors: null }), 'premium')
  assert.equal(timeKind({ title: 'Local gig', start: '20:00', doors: null, source: 'organiser' }), 'start')
  assert.equal(timeKind({ title: 'X', start: '19:00', doors: null, hasActTimes: true }), 'start')
  assert.equal(timeKind({ title: 'X', start: '18:00', doors: '18:00', hasActTimes: true }), 'listed', 'the doors open at the listed time: it is not the start')
  assert.equal(timeKind({ title: 'X', start: null, doors: null }), 'none')
  assert.equal(timeLabel('listed'), 'Listed time')
  assert.equal(isPremiumPackage('Jimmy Carr - VIP Package'), true)
  assert.equal(isPremiumPackage('Premiere'), false)
})
