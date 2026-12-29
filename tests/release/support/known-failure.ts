import test from 'node:test'
import { AssertionError } from 'node:assert/strict'

/**
 * A fault that exists today, written as the test it SHOULD pass (docs/stabilisation/stage-1-baseline.md lists each id).
 * The run stays green only while the fault is exactly this one: the assertion failing. If the code is fixed the run goes red
 * until `knownFailure(...)` is changed to `test(...)`, which locks the fix in. Any other error is a normal failure.
 */
export function knownFailure(id: string, name: string, fn: () => Promise<void> | void): void {
  test(`KNOWN FAILURE ${id}: ${name}`, async t => {
    try {
      await fn()
    } catch (err) {
      if (!(err instanceof AssertionError)) throw err
      t.diagnostic(`KNOWN FAILURE ${id} still present: ${err.message.split('\n')[0]}`)
      return
    }
    throw new Error(`${id} now passes. Change knownFailure('${id}', ...) to test(...) so the fix is protected.`)
  })
}
