// What a plan means for the seller's catalogue, and which seller link each event shows so that the buttons agree with it.
// Pure module: sellerJobs.ts loads and writes. The links themselves (with their affiliate tracking) are never edited here.
import type { Change, FeedPlan, HeldPerformance } from './feedReconcile.ts'
import { londonDay, londonStartMinutes, refKey } from './performanceIdentity.ts'
import { clock, sellerRef, type Pages, type Seller, type SellerRow } from './sellerPages.ts'

export interface LinkedRow { id: string; url: string; event_time: string | null; manual: boolean }
const feedMinutes = (time: string | null) => { const m = /^(\d{1,2}):(\d{2})/.exec(time ?? ''), v = m ? Number(m[1]) * 60 + Number(m[2]) : 0; return v || null }

/**
 * Several listings of one seller can be linked to one event (See Tickets often lists a show twice). A manually linked one
 * wins; otherwise the current link stays if it is still one of them (no churn); otherwise the one whose start is closest.
 */
export function chooseEventUrl(current: string | null, eventStartIso: string, rows: LinkedRow[]): string | null {
  if (!rows.length) return null
  const manual = rows.filter(r => r.manual)
  if (manual.length) return manual.some(r => r.url === current) ? current : [...manual].sort((a, b) => a.id.localeCompare(b.id))[0].url
  if (current && rows.some(r => r.url === current)) return current
  const at = londonStartMinutes(eventStartIso)
  const gap = (r: LinkedRow) => { const m = feedMinutes(r.event_time); return at === null || m === null ? 999 : Math.abs(at - m) }
  return [...rows].sort((a, b) => gap(a) - gap(b) || a.id.localeCompare(b.id))[0].url
}

export interface LinkRow { id: string; url: string; event_time: string | null; matched_event_id: string | null; match_status: string; gone_at: string | null; price?: number | null }
export interface LinkEvent { id: string; title: string; start_date: string; status: string; url: string | null; price?: number | null }
export interface LinkWrite { id: string; title: string; from: string | null; url: string | null; price: number | null }

/** Live events show one of their linked listings; a feed link nothing backs any more comes off. A link typed in by hand is left alone. */
export function linkWrites(rows: LinkRow[], events: LinkEvent[], withPrice: boolean, now: string): LinkWrite[] {
  const feedUrls = new Set(rows.map(r => r.url)), prices = new Map(rows.map(r => [r.url, r.price ?? null])), byEvent = new Map<string, LinkedRow[]>()
  for (const r of rows) {
    if (r.gone_at || !r.matched_event_id || !['auto_matched', 'approved_existing', 'approved_new'].includes(r.match_status)) continue
    byEvent.set(r.matched_event_id, [...(byEvent.get(r.matched_event_id) ?? []), { id: r.id, url: r.url, event_time: r.event_time, manual: r.match_status !== 'auto_matched' }])
  }
  const out: LinkWrite[] = []
  for (const e of events) {
    if (Date.parse(e.start_date) < Date.parse(now)) continue
    const linked = byEvent.get(e.id), was = e.price == null ? null : Number(e.price)
    if (linked && ['upcoming', 'on_sale', 'sold_out'].includes(e.status)) {
      const url = chooseEventUrl(e.url, e.start_date, linked), price = withPrice && url ? prices.get(url) ?? null : null
      if (url !== e.url || withPrice && price !== was) out.push({ id: e.id, title: e.title, from: e.url, url, price })
    } else if (!linked && e.url && feedUrls.has(e.url)) out.push({ id: e.id, title: e.title, from: e.url, url: null, price: null })
  }
  return out
}
/** The events these rows need looked at: linked ones, and any that show one of their addresses. */
export const linkedEventIds = (rows: LinkRow[]) => [...new Set(rows.filter(r => !r.gone_at && r.matched_event_id).map(r => r.matched_event_id!))]

// ── What a plan means for the catalogue ──────────────────────────────────────

export interface RowWrite { id: string; from: string | null; patch: { matched_event_id: string | null; match_status: string; match_reason: string; suggested?: string | null }; was: 'linked' | 'free' }
export const say = (l: { title: string; start: string; venue: { name: string | null } }) => `${l.title} | ${l.venue.name ?? 'no venue'} | ${londonDay(l.start)} ${clock(l.start)}`

/** The catalogue rows that have to change so that they say what the plan says. */
export function rowWrites(seller: Seller, rows: SellerRow[], plan: FeedPlan, pages: Pages, held: HeldPerformance[]): RowWrite[] {
  const byId = new Map(held.map(h => [h.id, h])), out: RowWrite[] = [], on = new Map(held.flatMap(h => h.offers.map(o => [refKey(o.ref), h.id])))
  const said = new Map(plan.changes.flatMap(c => 'row' in c ? [[c.row.ref.id, c] as [string, Change]] : []))
  for (const r of rows) {
    if (r.match_status === 'rejected') continue
    const c = said.get(r.id), key = refKey(sellerRef(seller, r.id)), linked = r.match_status === 'auto_matched' || r.match_status.startsWith('approved_')
    const set = (matched: string | null, status: string, reason: string, suggested: string | null = null) => {
      const text = reason.slice(0, 300)
      if (r.matched_event_id !== matched || r.match_status !== status || (r.match_reason ?? '') !== text) out.push({ id: r.id, from: r.matched_event_id, was: linked && r.matched_event_id ? 'linked' : 'free', patch: { matched_event_id: matched, match_status: status, match_reason: text, suggested } })
    }
    const page = on.get(key)
    if (page) {
      // Its show moved and the page may not follow: no button on the old day.
      if (!linked && c?.kind === 'review') { set(null, 'review', c.why, page); continue }
      // On a page already: nothing to say, unless the row does not know it (a run cut short after making the page).
      if (!linked || pages.pageOf(r.matched_event_id) !== page) set(page, pages.madeFrom.get(key) === page ? 'approved_new' : 'auto_matched', 'The page made from this listing')
      continue
    }
    if (!c) { set(null, 'no_match', 'Not a ticket for the show itself (parking, travel, hospitality or an upgrade)'); continue }
    if (c.kind === 'attach') set(c.id, 'auto_matched', `${say(byId.get(c.id)!)}: ${c.why}`)
    else if (c.kind === 'review') set(null, 'review', `${c.why}${c.ids.length ? `: ${c.ids.slice(0, 2).map(i => byId.has(i) ? say(byId.get(i)!) : i).join(' / ')}` : ''}`, c.ids.find(i => byId.has(i)) ?? null)
    else if (c.kind === 'create') set(null, 'no_match', 'No page for this performance yet')
    else if (c.kind === 'skip') set(null, 'no_match', `No page for it, and none is made: ${c.why.replace(/_/g, ' ')}`)
  }
  return out
}
