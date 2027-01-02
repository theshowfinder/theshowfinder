// A ticket seller's cancellation reaches the tourism copies of the same performance (26 Dec 2026, Trainspotting the
// Musical, Theatre Royal Nottingham: all 8 Ticketmaster performances cancelled, Visit Nottinghamshire still listing it).
// On the shared rules: the very performance, not "the same title that day", and only on a cancellation somebody stated. A
// listing that merely left Ticketmaster is no statement. Pure module.
import { hasSeveral } from './feedReconcile.ts'
import { comparePerformance, londonDay, ownRef, type Listing } from './performanceIdentity.ts'
import { sourceOf, type SnapEvent } from './repairPlan.ts'
import { AUTHORITY, sellsTickets, type Source } from './sourceAuthority.ts'

export interface CancelRow extends SnapEvent { /** details.status_said */ said?: { said: string; by: string; confirms?: true } | null }
export interface SellerCancellation { id: string; by: string; source: Source; seller: string }

const LIVE = new Set(['upcoming', 'on_sale', 'sold_out'])
const listing = (e: CancelRow): Listing => ({ title: e.title, start: e.start_date, doors: e.doors, venue: e.venue, ref: ownRef(e), sport: !!e.sport })
/** Who stated that this row is cancelled; null when nobody did in so many words. */
const statedBy = (e: CancelRow): string | null => e.status !== 'cancelled' ? null
  : e.said?.said === 'cancelled' && !e.said.confirms ? e.said.by : sourceOf(e.source) === 'ticketmaster' && !e.goneFromTicketmaster ? 'ticketmaster' : null

/** Live council and tourism pages whose performance a ticket seller cancelled, while no seller still has it on sale. */
export function cancelledBySeller(rows: CancelRow[]): SellerCancellation[] {
  const days = new Map<string, CancelRow[]>()
  for (const r of rows) if (!r.merged_into) { const k = `${r.venue.id ?? r.venue.name}|${londonDay(r.start_date)}`, d = days.get(k); if (d) d.push(r); else days.set(k, [r]) }
  const out: SellerCancellation[] = []
  for (const day of days.values()) for (const c of day) {
    if (sourceOf(c.source) !== 'council' || !LIVE.has(c.status)) continue
    const others = day.filter(r => r !== c && sellsTickets(sourceOf(r.source))), several = hasSeveral(listing(c), day.filter(r => r !== c).map(listing))
    const like = (r: CancelRow) => comparePerformance(listing(c), listing(r), { several }).verdict
    // Anything still on sale that is, or may be, this performance speaks against it.
    if (others.some(r => LIVE.has(r.status) && like(r) !== 'different')) continue
    // No time on our page and every performance of that day cancelled: whichever it is, it is off.
    const off = others.filter(r => statedBy(r)), sure = off.filter(r => like(r) === 'same'), all = several ? off.filter(r => like(r) === 'uncertain') : []
    const seller = [...(sure.length ? sure : all)].sort((a, b) => AUTHORITY[sourceOf(b.source)] - AUTHORITY[sourceOf(a.source)] || a.id.localeCompare(b.id))[0]
    if (seller) out.push({ id: c.id, by: statedBy(seller)!, source: sourceOf(seller.source), seller: seller.id })
  }
  return out
}
