import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isNoRows, isPastEnd, isDbFailure, createLookupGuard, throwIfDbFailure, withDbRetry, DbUnavailableError } from './dbResult.ts'

// Error bodies as the live database sent them, 29 Dec 2026 (the last "multiple" one is the client library's own).
const ZERO = { code: 'PGRST116', details: 'The result contains 0 rows', hint: null, message: 'Cannot coerce the result to a single JSON object' }
const TWO = { ...ZERO, details: 'The result contains 2 rows' }
const TWO_CLIENT = { code: 'PGRST116', details: 'Results contain 2 rows, application/vnd.pgrst.object+json requires 1 row', hint: null, message: 'JSON object requested, multiple (or no) rows returned' }
const SCHEMA = { code: 'PGRST106', details: null, hint: 'Only the following schemas are exposed: public, graphql_public', message: 'Invalid schema: nope' }
const PAST_END = { code: 'PGRST103', details: 'An offset of 24 was requested, but there are only 0 rows.', hint: null, message: 'Requested range not satisfiable' }
const BAD_LIMIT = { ...PAST_END, details: 'Limit should be greater than or equal to zero.' }
const BAD_RANGE = { ...PAST_END, details: 'The lower boundary must be lower than or equal to the upper boundary in the Range header.' }

test('only a confirmed zero rows, or a list read past its end, is "nothing there"', () => {
  assert.equal(isNoRows(ZERO), true)
  assert.equal(isPastEnd(PAST_END), true)
  for (const e of [ZERO, PAST_END]) assert.equal(isDbFailure(e), false)
  for (const e of [TWO, TWO_CLIENT, { ...ZERO, details: 'The result contains 10 rows' }, { code: 'PGRST116' }, SCHEMA, BAD_LIMIT, BAD_RANGE, { code: 'PGRST103' }, { ...PAST_END, details: 'An offset of 5 was requested, but there are only 9 rows.' }]) {
    assert.equal(isNoRows(e), false); assert.equal(isPastEnd(e), false); assert.equal(isDbFailure(e), true, JSON.stringify(e))
  }
})

test('the lookup guard: zero rows and past the end pass; the same status codes for other reasons fail', async () => {
  const ask = async (status: number, body: unknown) => {
    const guard = createLookupGuard(1, 1)
    const res = await guard.wrap(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))('http://x')
    return { status: res.status, failed: !!guard.failure() }
  }
  assert.deepEqual(await ask(406, ZERO), { status: 406, failed: false })
  assert.deepEqual(await ask(416, PAST_END), { status: 416, failed: false })
  for (const [status, body] of [[406, TWO], [406, SCHEMA], [416, BAD_LIMIT], [416, BAD_RANGE], [406, '<html>Not acceptable</html>'], [416, ''], [406, PAST_END], [416, ZERO], [404, ZERO]] as const) {
    assert.deepEqual(await ask(status, body), { status: 500, failed: true }, `${status} ${JSON.stringify(body)}`)
  }
})

test('no rows is not a failure', () => {
  assert.equal(isDbFailure({ code: '57014', message: 'statement timeout' }), true)
  assert.equal(isDbFailure(null), false)
  assert.doesNotThrow(() => throwIfDbFailure(ZERO, 'x'))
  assert.throws(() => throwIfDbFailure({ message: 'fetch failed' }, 'x'), DbUnavailableError)
  assert.throws(() => throwIfDbFailure(TWO, 'x'), DbUnavailableError)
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
  const r = await withDbRetry(async () => { n++; return { data: null, error: ZERO } }, 'x', 3, 1)
  assert.equal(n, 1)
  assert.equal(r.data, null)
  await assert.rejects(withDbRetry(async () => ({ data: null, error: { message: 'down' } }), 'events page', 2, 1), /events page: down/)
})
