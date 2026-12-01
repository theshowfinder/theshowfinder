import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adminAlertRecipients, alertSubject, DEFAULT_ALERT_ADDRESS } from './adminAlertRecipients.ts'

test('falls back to hello@ when nothing is set', () => {
  assert.deepEqual(adminAlertRecipients(''), [DEFAULT_ALERT_ADDRESS])
  assert.deepEqual(adminAlertRecipients(undefined), [DEFAULT_ALERT_ADDRESS])
  assert.deepEqual(adminAlertRecipients('not an email'), [DEFAULT_ALERT_ADDRESS])
})

test('reads one or several addresses, drops duplicates and junk', () => {
  assert.deepEqual(adminAlertRecipients('Me@Example.com'), ['me@example.com'])
  assert.deepEqual(adminAlertRecipients('a@x.com, b@y.co.uk;a@x.com junk'), ['a@x.com', 'b@y.co.uk'])
})

test('subject is prefixed and kept short', () => {
  assert.equal(alertSubject('New event live:  Comedy   Night'), 'ShowFinder: New event live: Comedy Night')
  assert.ok(alertSubject('x'.repeat(300)).length <= 'ShowFinder: '.length + 110)
})
