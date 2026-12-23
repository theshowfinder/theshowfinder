'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/admin-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { refundOrder } from '@/lib/ticketPayments'

type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any

export async function refundOrderAction(form: FormData) {
  await requireAdmin()
  const id = String(form.get('id') ?? '')
  const event = String(form.get('event') ?? '')
  const reason = String(form.get('reason') ?? '').trim().slice(0, 200)
  let msg = 'Refunded.'
  try { await refundOrder(createAdminClient(), id, reason) } catch (err) { msg = `Refund failed: ${err instanceof Error ? err.message : String(err)}` }
  revalidatePath('/admin/ticket-sales')
  redirect(`/admin/ticket-sales?event=${encodeURIComponent(event)}&msg=${encodeURIComponent(msg)}`)
}

/** Event cancelled: refund every ticket holder in full and mark the event cancelled. */
export async function refundEventAction(form: FormData) {
  await requireAdmin()
  const event = String(form.get('event') ?? '')
  if (String(form.get('confirm') ?? '') !== 'REFUND') redirect(`/admin/ticket-sales?event=${encodeURIComponent(event)}&msg=${encodeURIComponent('Type REFUND to confirm.')}`)
  const db = createAdminClient() as Loose
  const { data: orders } = await db.from('ticket_orders').select('id').eq('event_id', event).eq('status', 'confirmed')
  let ok = 0, failed = 0
  for (const o of (orders ?? []) as Array<{ id: string }>) {
    try { await refundOrder(db, o.id, 'The event has been cancelled.'); ok++ } catch { failed++ }
  }
  if (!failed) await db.from('events').update({ status: 'cancelled' }).eq('id', event)
  revalidatePath('/admin/ticket-sales')
  redirect(`/admin/ticket-sales?event=${encodeURIComponent(event)}&msg=${encodeURIComponent(`Refunded ${ok} order${ok === 1 ? '' : 's'}${failed ? `, ${failed} failed (event not marked cancelled)` : ', event marked cancelled'}.`)}`)
}

/**
 * Take an event off the site (Chris, 23 Dec 2026: test listings and old dates in Ticket sales). Only when nobody holds
 * a ticket for it: an event with tickets out needs "Refund all and cancel event" instead. The event is marked
 * cancelled, hidden from every list and page (listing_hides) and its tickets taken off sale. Nothing is erased, so it
 * can be put back.
 */
export async function removeEventAction(form: FormData) {
  await requireAdmin()
  const event = String(form.get('event') ?? '')
  if (form.get('confirm') !== 'yes') redirect(`/admin/ticket-sales?msg=${encodeURIComponent('Tick the box to confirm removing it.')}`)
  const db = createAdminClient() as Loose
  const { count } = await db.from('ticket_orders').select('id', { count: 'exact', head: true }).eq('event_id', event).eq('status', 'confirmed')
  if ((count ?? 0) > 0) redirect(`/admin/ticket-sales?event=${encodeURIComponent(event)}&msg=${encodeURIComponent('People hold tickets for this event: use "Refund all and cancel event" instead.')}`)
  await db.from('events').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', event)
  await db.from('listing_hides').upsert({ event_id: event, reason: 'Removed in Admin -> Ticket sales', hidden_by: 'admin' }, { onConflict: 'event_id' })
  await db.from('ticket_types').update({ active: false }).eq('event_id', event)
  revalidatePath('/admin/ticket-sales')
  revalidatePath('/events/[slug]', 'page')
  redirect(`/admin/ticket-sales?msg=${encodeURIComponent('Removed from the site.')}`)
}
