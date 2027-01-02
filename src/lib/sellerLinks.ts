// What a plan means for the seller's catalogue, and which seller link each event shows so that the buttons agree with it.
// Pure module: sellerJobs.ts loads and writes. The links themselves (with their affiliate tracking) are never edited here.
import { isOff, MIN_FEED_SHARE, type Change, type FeedPlan, type HeldPerformance } from './feedReconcile.ts'
import { londonDay, londonStartMinutes, pageId, refKey } from './performanceIdentity.ts'
import { LIVE_EVENT_STATUSES } from './listedEvents.ts'
import { clock, sellerRef, type Pages, type Seller, type SellerRow, type SiteEvent } from './sellerPages.ts'
import { poundsFrom } from './stubhubPrice.ts'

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

/** The seller's own id in one of its addresses, where it puts one there. */
const showId = (url: string) => /\/(?:event\/|show-)(\d+)/.exec(url)?.[1] ?? null
/**
 * Whether a button that is in nobody's list stays exactly as it is. Typed in by hand, or the same listing under another form
 * of its address, tracking and all ("…/show-304428?aff=showfinder"): yes. StubHub puts the date in the address, so there the
 * same listing at a new address has moved.
 */
const keepAddress = (current: string, rows: LinkedRow[]) => {
  const same = rows.find(r => showId(r.url) !== null && showId(r.url) === showId(current))
  return !same || pageId(same.url) === pageId(current) || !/stubhub\./i.test(same.url)
}

/** Live events show one of their linked listings; a feed link nothing backs any more comes off. */
export function linkWrites(rows: LinkRow[], events: LinkEvent[], withPrice: boolean, now: string): LinkWrite[] {
  const feedUrls = new Set(rows.map(r => r.url)), byHand = new Set(rows.filter(r => r.match_status === 'approved_existing').map(r => `${r.matched_event_id} ${r.url}`)), prices = new Map(rows.map(r => [r.url, r.price ?? null])), byEvent = new Map<string, LinkedRow[]>()
  for (const r of rows) {
    if (r.gone_at || !r.matched_event_id || !['auto_matched', 'approved_existing', 'approved_new'].includes(r.match_status)) continue
    byEvent.set(r.matched_event_id, [...(byEvent.get(r.matched_event_id) ?? []), { id: r.id, url: r.url, event_time: r.event_time, manual: r.match_status === 'approved_existing' }])
  }
  const out: LinkWrite[] = []
  for (const e of events) {
    if (Date.parse(e.start_date) < Date.parse(now)) continue
    if (e.url && (byHand.has(`${e.id} ${e.url}`) && !byEvent.has(e.id) || !feedUrls.has(e.url) && keepAddress(e.url, byEvent.get(e.id) ?? []))) continue   // a person's link, or an address we did not put there
    const linked = byEvent.get(e.id), was = e.price == null ? null : Number(e.price)
    if (linked && ['upcoming', 'on_sale', 'sold_out'].includes(e.status)) {
      const url = chooseEventUrl(e.url, e.start_date, linked), price = withPrice && url ? prices.get(url) ?? null : null
      if (url !== e.url || withPrice && price !== was) out.push({ id: e.id, title: e.title, from: e.url, url, price })
    } else if (!linked && e.url && feedUrls.has(e.url)) out.push({ id: e.id, title: e.title, from: e.url, url: null, price: null })
  }
  return out
}
// ── What a plan means for the catalogue ──────────────────────────────────────

export interface RowWrite { id: string; from: string | null; patch: { matched_event_id: string | null; match_status: string; match_reason: string; suggested?: string | null }; was: 'linked' | 'free' }
export const say = (l: { title: string; start: string; venue: { name: string | null } }) => `${l.title} | ${l.venue.name ?? 'no venue'} | ${londonDay(l.start)} ${clock(l.start)}`

/** The catalogue rows that have to change so that they say what the plan says. */
export function rowWrites(seller: Seller, rows: SellerRow[], plan: FeedPlan, pages: Pages, held: HeldPerformance[]): RowWrite[] {
  const byId = new Map(held.map(h => [h.id, h])), out: RowWrite[] = [], on = new Map(held.flatMap(h => h.offers.map(o => [refKey(o.ref), h.id])))
  const said = new Map(plan.changes.flatMap(c => 'row' in c ? [[c.row.ref.id, c] as [string, Change]] : []))
  for (const r of rows) {
    if (r.match_status === 'rejected' || r.match_status === 'approved_existing') continue   // a person's word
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
    // The question is about the very page it is linked to, which is cancelled or hidden: nothing is sold there, and the link
    // is right again if the page comes back.
    if (linked && c.kind === 'review' && c.ids.includes(pages.pageOf(r.matched_event_id) ?? '')) continue
    if (c.kind === 'attach') set(c.id, 'auto_matched', `${say(byId.get(c.id)!)}: ${c.why}`)
    else if (c.kind === 'review') set(null, 'review', `${c.why}${c.ids.length ? `: ${c.ids.slice(0, 2).map(i => byId.has(i) ? say(byId.get(i)!) : i).join(' / ')}` : ''}`, c.ids.find(i => byId.has(i)) ?? null)
    else if (c.kind === 'create') set(null, 'no_match', 'No page for this performance yet')
    else if (c.kind === 'skip') set(null, 'no_match', `No page for it, and none is made: ${c.why.replace(/_/g, ' ')}`)
  }
  return out
}

// ── Everything a run would change, known before it changes anything ──────────

/** Links or buttons taken off or moved in one run. More than this means something is wrong with the run, not with them. */
export const MAX_RELINKED = 100
/** Resale copies taken off sale in one run because their show was cancelled. */
export const MAX_FOLLOWED = 20
export const LINK_COLUMN = { see_tickets: 'see_tickets_affiliate_url', gigsberg: 'gigsberg_affiliate_url', stubhub: 'stubhub_url' } as const satisfies Record<Seller, keyof SiteEvent>

export interface RunWrites {
  /** Why nothing may be written at all. */
  stop: string | null
  rows: RowWrite[]
  moves: Array<Extract<Change, { kind: 'update' }>>
  off: Array<Extract<Change, { kind: 'follow' }>>
  buttons: LinkWrite[]
  /** Existing links this run would undo: catalogue links, and the events whose button would go or change. */
  affected: { links: number; buttons: number }
  notes: string[]
}

/** `gone`: listings the seller dropped, whose addresses may still be on a button. */
export function decideWrites(seller: Seller, rows: SellerRow[], gone: LinkRow[], plan: FeedPlan, pages: Pages, held: HeldPerformance[], events: SiteEvent[], now: string): RunWrites {
  const col = LINK_COLUMN[seller], priced = seller === 'stubhub', byId = new Map(held.map(h => [h.id, h]))
  const out: RunWrites = { stop: null, rows: [], moves: [], off: [], buttons: [], affected: { links: 0, buttons: 0 }, notes: [] }
  if (plan.rejected) return { ...out, stop: plan.problems.at(-1) ?? 'the list was not believed' }
  // A list that lacks the listings our own buttons point to was not read whole, however well the reading went.
  const known = new Set([...rows, ...gone].map(r => showId(r.url) ?? pageId(r.url))), marks = (u: string) => showId(u) ?? pageId(u)
  const ours = events.filter(e => e[col] && LIVE_EVENT_STATUSES.includes(e.status) && (seller !== 'see_tickets' || !/\/n\/tour\//.test(e[col]!)))   // See Tickets run pages are not in its feed
  const backed = ours.filter(e => known.has(marks(e[col]!))).length
  if (ours.length >= 20 && backed < ours.length * MIN_FEED_SHARE) return { ...out, stop: `the list holds only ${backed} of the ${ours.length} listings our buttons point to: treated as broken` }

  out.rows = rowWrites(seller, rows, plan, pages, held)
  // Only the listing a page was made from changes that page.
  out.moves = plan.changes.filter(c => c.kind === 'update').filter(c => { const h = byId.get(c.id)!; return !!h.ref && refKey(h.ref) === refKey(c.row.ref) })
  const follows = plan.changes.filter(c => c.kind === 'follow'), off = follows.filter(c => isOff(c.claim.said))
  out.off = off.slice(0, MAX_FOLLOWED)
  if (off.length > MAX_FOLLOWED) out.notes.push(`${off.length} copies of cancelled shows, over the limit of ${MAX_FOLLOWED}: the rest next time`)
  for (const c of follows) if (!isOff(c.claim.said)) out.notes.push(`for a person: ${c.why}: ${say(byId.get(c.id)!)}`)

  // The buttons as they would be once all that is written.
  const patch = new Map(out.rows.map(w => [w.id, w.patch])), starts = new Map(out.moves.filter(c => c.fields.includes('start')).map(c => [c.id, c.row.start])), ending = new Set(out.off.map(c => c.id))
  const after: LinkRow[] = [...rows.map(r => ({ id: r.id, url: r.url, event_time: r.event_time, matched_event_id: r.matched_event_id, match_status: r.match_status, gone_at: null, price: priced ? poundsFrom(r.price ?? null) : null, ...(patch.get(r.id) ?? {}) })), ...gone]
  out.buttons = linkWrites(after, events.filter(e => !ending.has(e.id)).map(e => ({ id: e.id, title: e.title, start_date: starts.get(e.id) ?? e.start_date, status: e.status, url: e[col] ?? null, price: priced && e.stubhub_from != null ? Number(e.stubhub_from) : null })), priced, now)
  out.affected = { links: out.rows.filter(w => w.was === 'linked').length, buttons: out.buttons.filter(b => b.from !== null && b.url !== b.from).length }
  if (Math.max(out.affected.links, out.affected.buttons) > MAX_RELINKED) out.stop = `${out.affected.links} existing links and ${out.affected.buttons} ticket buttons would be taken off or moved, over the limit of ${MAX_RELINKED}: nothing was changed`
  return out
}
