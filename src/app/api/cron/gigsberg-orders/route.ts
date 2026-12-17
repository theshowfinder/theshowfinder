import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { withJobRun } from '@/lib/jobRuns'
import { getGigsbergAffiliateOrders } from '@/lib/gigsbergAffiliate'
import { normaliseGigsbergOrder, money } from '@/lib/gigsbergOrders'
import { alertAdmin } from '@/lib/adminAlert'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

// Every 3 hours (vercel.json): Gigsberg's list of orders made through our affiliate links (Chris, 16 Dec 2026: "how do
// I know when I make a sale via one of those links"). New orders are saved in gigsberg_orders (migration 146) and
// emailed to Chris; Admin -> Gigsberg lists them. On the very first run the orders already there are saved without an
// email each (one summary instead).
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any
const MAX_PAGES = 5

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const db = createAdminClient() as Loose

  const { count: before, error: countErr } = await db.from('gigsberg_orders').select('order_key', { count: 'exact', head: true })
  if (countErr) return NextResponse.json({ success: false, error: `${countErr.message} (has migration 146 been run?)` }, { status: 500 })
  const firstRun = (before ?? 0) === 0

  const fetched: unknown[] = []
  let total = 0
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await getGigsbergAffiliateOrders({ sort_by: 'order_id', sort_order: 'desc', page })
    total = Number(res.total) || 0
    fetched.push(...(res.items ?? []))
    if (!res.nextPage || !(res.items ?? []).length) break
  }
  const orders = fetched.map(normaliseGigsbergOrder).filter((o): o is NonNullable<typeof o> => !!o)
  if (!orders.length) return NextResponse.json({ success: true, total, fetched: fetched.length, new: 0 })

  const { data: known } = await db.from('gigsberg_orders').select('order_key, status').in('order_key', orders.map(o => o.orderKey))
  const knownStatus = new Map(((known ?? []) as Loose[]).map(k => [k.order_key, k.status]))
  const fresh = orders.filter(o => !knownStatus.has(o.orderKey))
  const now = new Date().toISOString()
  const rawById = new Map(fetched.map(r => [normaliseGigsbergOrder(r)?.orderKey, r]))
  const { error } = await db.from('gigsberg_orders').upsert(orders.map(o => ({
    order_key: o.orderKey, event_name: o.eventName, quantity: o.quantity, amount: o.amount, commission: o.commission,
    commission_estimated: o.commissionEstimated, currency: o.currency, status: o.status, ordered_at: o.orderedAt,
    raw: rawById.get(o.orderKey) ?? {}, updated_at: now,
  })), { onConflict: 'order_key' })
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })

  const line = (o: (typeof orders)[number]) => `- ${o.eventName ?? 'Order'}${o.quantity ? ` x${o.quantity}` : ''}: ${money(o.amount, o.currency)}, commission ${money(o.commission, o.currency)}${o.commissionEstimated ? ' (est. 9%)' : ''}${o.status ? ` [${o.status}]` : ''}`
  if (fresh.length && firstRun) {
    await alertAdmin(`Gigsberg sales tracking is on: ${fresh.length} order${fresh.length === 1 ? '' : 's'} so far`, [
      'Gigsberg orders made through TheShowFinder links, as Gigsberg reports them:', '', ...fresh.slice(0, 30).map(line), '',
      'From now on you get an email for each new one. All orders: https://www.theshowfinder.com/admin/gigsberg',
    ])
  } else if (fresh.length) {
    const sum = fresh.reduce((t, o) => t + (o.commission ?? 0), 0)
    await alertAdmin(`New Gigsberg sale${fresh.length === 1 ? '' : 's'}: ${fresh[0].eventName ?? 'order'}${fresh.length > 1 ? ` + ${fresh.length - 1} more` : ''} (${money(sum, fresh[0].currency)} commission)`, [
      `${fresh.length} new order${fresh.length === 1 ? '' : 's'} through TheShowFinder links:`, '', ...fresh.map(line), '',
      'Commission is confirmed by Gigsberg after the event. All orders: https://www.theshowfinder.com/admin/gigsberg',
    ])
  }
  return NextResponse.json({ success: true, total, fetched: fetched.length, new: fresh.length, firstRun })
}

export const GET = withJobRun('gigsberg-orders', handleGet)
