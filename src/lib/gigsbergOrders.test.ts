import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normaliseGigsbergOrder, money } from './gigsbergOrders.ts'

test('reads an order whatever Gigsberg calls the fields', () => {
  const o = normaliseGigsbergOrder({ order_id: 5512, event: { name: 'André Rieu' }, quantity: 2, total: '310.00', currency_code: 'GBP', status: 'completed', created_at: '2026-12-17 10:15:00' })
  assert.equal(o?.orderKey, '5512')
  assert.equal(o?.eventName, 'André Rieu')
  assert.equal(o?.amount, 310)
  assert.equal(o?.commission, 27.9)
  assert.equal(o?.commissionEstimated, true)
  assert.equal(o?.orderedAt, '2026-12-17T10:15:00.000Z')
})

test("Gigsberg's own commission figure wins over the estimate", () => {
  const o = normaliseGigsbergOrder({ id: 'A1', event_name: 'Dynamo', amount: 100, commission: 8.5 })
  assert.equal(o?.commission, 8.5)
  assert.equal(o?.commissionEstimated, false)
})

test('no id, no order', () => {
  assert.equal(normaliseGigsbergOrder({ total: 10 }), null)
  assert.equal(normaliseGigsbergOrder('x'), null)
  assert.equal(money(27.9, 'GBP'), '£27.90')
  assert.equal(money(null, null), '—')
})
