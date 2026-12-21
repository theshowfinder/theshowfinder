import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isNoRows, isDbFailure, throwIfDbFailure, withDbRetry, DbUnavailableError } from './dbResult.ts'

test('no rows is not a failure', () => {
  assert.equal(isNoRows({ code: 'PGRST116' }), true)
  assert.equal(isDbFailure({ code: 'PGRST116' }), false)
  assert.equal(isDbFailure({ code: '57014', message: 'statement timeout' }), true)
  assert.equal(isDbFailure(null), false)
  assert.doesNotThrow(() => throwIfDbFailure({ code: 'PGRST116' }, 'x'))
  assert.throws(() => throwIfDbFailure({ message: 'fetch failed' }, 'x'), DbUnavailableError)
})

test('retries a failure, then succeeds', async () => {
  let n = 0
  const r = await withDbRetry(async () => (++n < 3 ? { data: null, error: { message: 'timeout' } } : { data: 1, error: null }), 'x', 3, 1)
  assert.equal(r.data, 1)
  assert.equal(n, 3)
})

test('a thrown network error is retried too', async () => {
  let n = 0
  const r = await withDbRetry(async () => { if (++n === 1) throw new Error('ECONNRESET'); return { data: 2, error: null } }, 'x', 3, 1)
  assert.equal(r.data, 2)
})

test('no rows returns at once; constant failure throws', async () => {
  let n = 0
  const r = await withDbRetry(async () => { n++; return { data: null, error: { code: 'PGRST116' } } }, 'x', 3, 1)
  assert.equal(n, 1)
  assert.equal(r.data, null)
  await assert.rejects(withDbRetry(async () => ({ data: null, error: { message: 'down' } }), 'events page', 2, 1), /events page: down/)
})
