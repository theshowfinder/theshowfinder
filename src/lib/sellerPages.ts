// What the seller jobs give the shared planner (feedReconcile.ts): our pages with the seller listings on them, and one
// seller's catalogue as rows. Pure module, so the replay (scripts/stage3/seller-replay.ts) runs exactly what the jobs run.
import { eveningFix, feedCategory, londonToUtcIso, notListable, resolveFeedCity } from './feedImportRules.ts'
import { isOff, reconcileFeed, startDoubts, type FeedPlan, type FeedRow, type HeldPerformance } from './feedReconcile.ts'
import { londonStartMinutes, ownRef, pageId, productOf, refKey, withSellerId, type Listing, type ProviderRef } from './performanceIdentity.ts'
import type { StatusClaim } from './sourceAuthority.ts'
import type { StatusSaid } from './statusHold.ts'
import { pickSameVenue } from './venueAlias.ts'

export type Seller = 'see_tickets' | 'gigsberg' | 'stubhub'
/** The order they are read in: who sells the ticket itself first, so a new show's page is made from that seller. */
export const SELLERS: Seller[] = ['see_tickets', 'gigsberg', 'stubhub']
const LINKED = new Set(['auto_matched', 'approved_existing', 'approved_new'])
/** Set by a person, or the seller's own page. The jobs never undo these. */
const SETTLED = new Set(['approved_existing', 'approved_new'])
const LIVE = new Set(['upcoming', 'on_sale', 'sold_out'])
/** A listing the seller's feed has not shown for this long gets no new page: the feed may be stale or half read. */
export const MAX_UNSEEN_HOURS = 60

export interface SiteEvent {
  id: string; title: string; slug: string; source: string | null; source_url: string | null; ticketmaster_id: string | null; status: string
  start_date: string; doors_time: string | null; merged_into: string | null; is_addon: boolean | null; category: string | null; venue_id: string | null
  /** Ticketmaster stopped listing it: nobody said cancelled. */
  gone: string | null
  kick: string | null; said: StatusSaid | null
  /** The sellers' buttons on it, as they stand. */
  see_tickets_affiliate_url?: string | null; gigsberg_affiliate_url?: string | null; stubhub_url?: string | null; stubhub_from?: number | string | null
}
export interface SiteVenue { id: string; name: string | null; city: string | null; postcode: string | null; lat: number | null; lng: number | null; dup: string | null; aliases?: string[] | null }
export interface SiteData { events: SiteEvent[]; venues: SiteVenue[]; hides: string[]; canonical: Array<{ id: string; canonical_id: string; is_canonical: boolean }> }
export interface SellerRow {
  id: string; name: string; event_date: string; event_time: string | null; venue: string | null; city: string | null; address?: string | null
  acts: Array<string | null>; url: string; matched_event_id: string | null; match_status: string; match_reason?: string | null
  /** The seller's own kinds: See Tickets genre, Gigsberg type and sub-type, StubHub category. */
  kind?: string | null; subKind?: string | null
  seen?: string | null
  /** StubHub: its lowest price, in dollars. */
  price?: number | string | null
  /** The seller's text, for a start late at night. */
  text?: string | null
}

const cityCache = new Map<string, string | null>()
const cityOf = (raw: string | null, address?: string | null) => { const k = `${raw}|${address ?? ''}`; if (!cityCache.has(k)) cityCache.set(k, resolveFeedCity(raw, address)); return cityCache.get(k)! }

/** The venues we know, and which of them a seller's venue name is. */
export function venueBook(venues: SiteVenue[]) {
  const byId = new Map(venues.map(v => [v.id, v])), towns = new Map<string, SiteVenue[]>(), found = new Map<string, SiteVenue | null>()
  const kept = (v: SiteVenue) => byId.get(v.dup ?? '') ?? v
  const as = (v: SiteVenue): Listing['venue'] => ({ id: v.id, name: v.name, city: cityOf(v.city), postcode: v.postcode, lat: v.lat, lng: v.lng })
  for (const v of venues) { const c = (cityOf(v.city) ?? '').toLowerCase(), l = towns.get(c); if (l) l.push(v); else towns.set(c, [v]) }
  const cards = new Map<string, Listing['venue']>()
  return {
    of(id: string | null): Listing['venue'] {
      const v = byId.get(id ?? ''); if (!v) return { id: null, name: null }
      const k = kept(v); if (!cards.has(k.id)) cards.set(k.id, as(k)); return cards.get(k.id)!
    },
    named(name: string | null, city: string | null): SiteVenue | null {
      const k = `${name}|${city}`.toLowerCase()
      if (!found.has(k)) { const hit = name && city ? pickSameVenue((towns.get(city.toLowerCase()) ?? []).map(v => ({ ...v, details: v.aliases ? { aliases: v.aliases } : null })), name, city) : null; found.set(k, hit ? kept(hit) : null) }
      return found.get(k)!
    },
  }
}
export type VenueBook = ReturnType<typeof venueBook>

/** "11PM - 6AM", "doors 23:00": the seller's own words give the hour of a late start. */
function textBacks(text: string | null | undefined, time: string | null): boolean {
  const m = /^(\d\d):(\d\d)/.exec(time ?? '')
  if (!text || !m) return false
  const h = Number(m[1]), h12 = h % 12 || 12, min = m[2]
  return new RegExp(String.raw`\b(?:${h}[:.]${min}|${h12}(?:[:.]${min})${min === '00' ? '?' : ''}\s*(?:pm|p\.m))\b`, 'i').test(text)
}

const sportOf = (seller: Seller, r: SellerRow) => seller === 'stubhub' ? r.kind === 'sports' : feedCategory(seller, r.kind, r.subKind) === 'sports'
export const sellerRef = (seller: Seller, id: string): ProviderRef => ({ provider: seller, source: seller, id: String(id) })

/** One seller's catalogue as the planner reads it. `now` decides what is too old or unseen for a page of its own. */
export function toFeedRows(seller: Seller, rows: SellerRow[], book: VenueBook, now: string): FeedRow[] {
  const today = now.slice(0, 10), out: Array<FeedRow & { lateTimeBacked: boolean }> = []
  for (const r of rows) {
    // Parking, transport, hospitality, VIP: never a performance, so never put on a show's page and never a page.
    if (r.match_status === 'rejected' || productOf(r.name) === 'package') continue
    const city = cityOf(r.city, r.address), known = book.named(r.venue, city), kind = seller === 'stubhub' ? null : feedCategory(seller, r.kind, r.subKind)
    const time = seller === 'see_tickets' ? eveningFix(r.event_time, { category: kind, title: r.name, venue: r.venue }) ?? null : r.event_time
    const unseen = r.seen ? (Date.parse(now) - Date.parse(r.seen)) / 3_600_000 : 0
    const venue = known ? book.of(known.id) : { name: r.venue, city }
    const noPage = notListable({ ...r, city, genre: seller === 'see_tickets' ? r.kind : null }, today) ?? (productOf(r.name) !== 'show' ? 'not_a_show' : unseen > MAX_UNSEEN_HOURS ? 'not_seen_lately' : null)
    out.push({ ref: sellerRef(seller, r.id), url: r.url, title: r.name, start: londonToUtcIso(r.event_date, time), venue, placeKnown: !!known && (!!known.postcode || known.lat != null), acts: [...new Set(r.acts.filter((a): a is string => !!a?.trim()))], sport: sportOf(seller, r), lateTimeBacked: textBacks(r.text, time), ...(noPage ? { noPage } : {}) })
  }
  const doubt = startDoubts(out)
  return out.map(({ lateTimeBacked, ...r }) => ({ ...r, doubt: doubt({ ...r, lateTimeBacked }) }))
}

export interface Pages {
  held: HeldPerformance[]
  /** The page an event belongs to: itself, or the one it is folded into or grouped under. */
  pageOf: (eventId: string | null) => string | null
  /** Pages made from a seller's listing, by that listing. */
  madeFrom: Map<string, string>
}

/** Every page we hold for a day to come, seen or not, with the seller listings that are on it today. */
export function toPages(site: SiteData, catalogues: Partial<Record<Seller, SellerRow[]>>, book: VenueBook): Pages {
  const byId = new Map(site.events.map(e => [e.id, e])), hidden = new Set(site.hides)
  // Extras (parking, a T-shirt) are not performances. A page made from a seller's own listing is, whatever its title looked
  // like: "To Touch a Pharaoh / I Am Wearing a T-Shirt" is a comedy show.
  const isExtra = (e: SiteEvent) => !!e.is_addon && !(SELLERS as string[]).includes(e.source ?? '')
  const shown = (e: SiteEvent | undefined) => !!e && LIVE.has(e.status) && !e.merged_into && !hidden.has(e.id) && !isExtra(e)
  // Grouped under a page that opens: a copy of it. Under one that does not, it stands for itself.
  const main = new Map(site.canonical.filter(m => !m.is_canonical && m.canonical_id !== m.id).map(m => [m.id, m.canonical_id]))
  const pageOf = (id: string | null): string | null => {
    let e = byId.get(id ?? '')
    for (let i = 0; e && i < 5; i++) {
      if (e.merged_into) { e = byId.get(e.merged_into); continue }
      const m = byId.get(main.get(e.id) ?? '')
      if (shown(e) && m && m !== e && shown(m)) { e = m; continue }
      break
    }
    return e && !e.merged_into ? e.id : null
  }
  // A seller's page knows itself by its address; the catalogue has the seller's id for that address.
  const idByPage = new Map(SELLERS.flatMap(s => (catalogues[s] ?? []).map(r => [`${s}/${pageId(r.url)}`, String(r.id)] as [string, string])))
  const refOf = (e: SiteEvent) => withSellerId(ownRef(e), idByPage)
  const listing = (e: SiteEvent): Listing => ({ title: e.title, start: e.start_date, doors: e.doors_time, venue: book.of(e.venue_id), ref: refOf(e), sport: e.category === 'sports' })
  const pages = new Map<string, HeldPerformance>(), madeFrom = new Map<string, string>()
  const isSeller = (r: ProviderRef | null): r is ProviderRef => !!r && (SELLERS as string[]).includes(r.provider) && r.basis !== 'page'
  for (const e of site.events) {
    if (isExtra(e) || pageOf(e.id) !== e.id) continue
    const l = listing(e), ref = l.ref ?? null, off = isOff(e.status) ? e.status as 'cancelled' | 'postponed' : null
    // Who said it is off. Ticketmaster's own rows say so themselves, unless it only stopped listing them.
    const by: Omit<StatusClaim, 'via'> | null = e.said ? { source: e.said.by.split('/')[0] as StatusClaim['source'], from: e.said.by, said: e.said.said, since: e.said.at } : ref?.provider === 'ticketmaster' && off && !e.gone ? { source: 'ticketmaster', from: refKey(ref), said: off, since: '2000-01-01' } : null
    const claims: StatusClaim[] = by && off ? [{ ...by, via: 'feed' }] : []
    pages.set(e.id, { ...l, id: e.id, status: hidden.has(e.id) || off && e.gone && !e.said ? 'unlisted' : off ?? (e.status === 'sold_out' ? 'sold_out' : LIVE.has(e.status) ? 'live' : 'unlisted'), offers: [], claims, copies: [], startFixed: !!e.kick })
    if (ref) pages.get(e.id)!.offers.push({ ref, url: e.source_url ?? '' })
    if (isSeller(ref)) madeFrom.set(refKey(ref), e.id)
  }
  for (const e of site.events) {
    if (isExtra(e) || pages.has(e.id)) continue
    const home = pages.get(pageOf(e.id) ?? '')
    if (!home) continue
    const l = listing(e), ref = l.ref ?? null
    if (LIVE.has(e.status)) home.copies!.push(l)
    if (isSeller(ref) && !home.offers.some(o => refKey(o.ref) === refKey(ref))) { home.offers.push({ ref, url: e.source_url ?? '' }); madeFrom.set(refKey(ref), home.id) }
  }
  for (const s of SELLERS) for (const r of catalogues[s] ?? []) {
    if (!LINKED.has(r.match_status)) continue
    const home = pages.get(pageOf(r.matched_event_id) ?? ''), ref = sellerRef(s, r.id)
    // An automatic link to a page that is off is not kept as if it were right: the row is placed afresh.
    if (!home || !SETTLED.has(r.match_status) && !['live', 'sold_out'].includes(home.status) && madeFrom.get(refKey(ref)) !== home.id) continue
    if (!home.offers.some(o => refKey(o.ref) === refKey(ref))) home.offers.push({ ref, url: r.url })
  }
  return { held: [...pages.values()], pageOf, madeFrom }
}

/** Where every listing of one seller belongs, and what to do about it. Writes nothing. */
export const planSeller = (seller: Seller, rows: FeedRow[], held: HeldPerformance[], o: { only?: boolean } = {}): FeedPlan =>
  // only: these rows are not the whole catalogue, so what is missing from them means nothing.
  reconcileFeed({ provider: seller, source: seller, rows, covers: o.only ? { productions: [] } : 'all', failed: [], via: 'feed', follows: 'days' }, held)

/** "19:30", or "no time". */
export const clock = (iso: string) => { const m = londonStartMinutes(iso); return m === null ? 'no time' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }
