// The seller jobs: See Tickets, Gigsberg and StubHub listings put on the right page, or sent to a person. One job for all
// three; what belongs where is decided by feedReconcile.ts, never here. feedEventImport.ts makes the new pages.
//
// REPORT-ONLY UNTIL SWITCHED ON. Everything is read and compared as usual and the plan is returned, but nothing is
// written, unless SELLER_IMPORT is "live" in the environment. The switch in feed_import_state still holds as well.
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllPages } from '@/lib/pagedFetch'
import { LIVE_EVENT_STATUSES } from '@/lib/listedEvents'
import { poundsFrom } from '@/lib/stubhubPrice'
import { readOnlyDb } from '@/lib/readOnlyDb'
import { isOff, type Change, type FeedRow, type HeldPerformance } from '@/lib/feedReconcile'
import { refKey } from '@/lib/performanceIdentity'
import { linkedEventIds, linkWrites, rowWrites, say, type LinkEvent, type LinkRow, type LinkWrite, type RowWrite } from '@/lib/sellerLinks'
import { planSeller, toFeedRows, toPages, venueBook, type Pages, type Seller, type SellerRow, type SiteData, type SiteEvent, type SiteVenue, type VenueBook } from '@/lib/sellerPages'
import { ukToday } from '@/lib/ukTime'
import { londonToUtcIso } from '@/lib/feedImportRules'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Loose = any
export const sellerWritesOn = () => process.env.SELLER_IMPORT === 'live'
/** The client for a run: one that cannot write, in a report-only run. */
export const sellerDb = (live: boolean): Loose => live ? createAdminClient() : readOnlyDb(createAdminClient())

/** Automatic links taken off or moved in one run. More than this means something is wrong with the run, not with them. */
export const MAX_RELINKED = 100
/** Resale copies taken off sale in one run because their show was cancelled. */
export const MAX_FOLLOWED = 20

export const TABLE: Record<Seller, string> = { see_tickets: 'see_tickets_catalogue_events', gigsberg: 'gigsberg_catalogue_events', stubhub: 'stubhub_catalogue_events' }
export const LINK_COLUMN: Record<Seller, string> = { see_tickets: 'see_tickets_affiliate_url', gigsberg: 'gigsberg_affiliate_url', stubhub: 'stubhub_url' }
const COLUMNS: Record<Seller, string> = {
  see_tickets: 'id, name, event_date, event_time, venue, city, url, matched_event_id, match_status, match_reason, last_seen_at, address:venue_address, act1:primary_artist, act2:second_artist, kind:genre',
  gigsberg: 'id, name, event_date, event_time, venue, city, url, matched_event_id, match_status, match_reason, last_seen_at, act1:performer1, act2:performer2, kind:type_name, subKind:sub_type',
  stubhub: 'id, name, event_date, event_time, venue, city, url, matched_event_id, match_status, match_reason, last_seen_at, act1:parent_name, kind:category',
}
type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

/** Every row by id, until an answer is empty (a short one may only be cut off). Throws when it cannot all be read: a page we
 *  failed to see must not look like no page. */
async function everyRow<T>(what: string, key: string, page: (after: string | null) => Page<T>): Promise<T[]> {
  const out: T[] = []
  for (let last: string | null = null; ;) {
    const { data, error } = await page(last)
    if (error) throw new Error(`could not read ${what}: ${error.message}`)
    out.push(...(data ?? []))
    if (!data?.length) return out
    last = String((data!.at(-1) as Record<string, unknown>)[key])
  }
}

export async function loadCatalogue(db: Loose, seller: Seller): Promise<SellerRow[]> {
  type Raw = Omit<SellerRow, 'acts' | 'seen'> & { act1: string | null; act2?: string | null; last_seen_at: string | null }
  const today = ukToday()
  const rows = await everyRow<Raw>(`the ${seller} catalogue`, 'id', last => { const q = db.from(TABLE[seller]).select(COLUMNS[seller]).is('gone_at', null).gte('event_date', today).order('id', { ascending: true }).limit(1000); return last ? q.gt('id', last) : q })
  // The seller's text is long, and only a start late at night needs it.
  const text = new Map<string, string | null>()
  if (seller === 'see_tickets') for (const r of await fetchAllPages<{ id: string; feed_description: string | null }>((a, b) => db.from(TABLE[seller]).select('id, feed_description').is('gone_at', null).gte('event_date', today).gte('event_time', '22:45').order('id', { ascending: true }).range(a, b))) text.set(String(r.id), r.feed_description)
  return rows.map(({ act1, act2, last_seen_at, ...r }) => ({ ...r, id: String(r.id), acts: [act1, act2 ?? null], seen: last_seen_at, text: text.get(String(r.id)) ?? null }))
}

export interface SellerSite { site: SiteData; book: VenueBook; catalogues: Record<Seller, SellerRow[]>; pages: Pages; now: string }
export async function loadSellerSite(db: Loose): Promise<SellerSite> {
  const now = new Date().toISOString(), today = londonToUtcIso(ukToday(), null)   // from the start of today: a show that began an hour ago still has its links
  const events = everyRow<SiteEvent>('our events', 'id', last => { const q = db.from('events').select('id, title, slug, source, source_url, ticketmaster_id, status, start_date, doors_time, merged_into, is_addon, category, venue_id, gone:details->>removed_from_ticketmaster_at, kick:details->>kickoff_source, said:details->status_said').gte('start_date', today).order('id', { ascending: true }).limit(1000); return last ? q.gt('id', last) : q })
  const venues = everyRow<SiteVenue>('our venues', 'id', last => { const q = db.from('venues').select('id, name, city, postcode, lat, lng, dup:details->>duplicate_of, aliases:details->aliases').order('id', { ascending: true }).limit(1000); return last ? q.gt('id', last) : q })
  const canonical = everyRow<SiteData['canonical'][number]>('which pages are copies', 'id', last => { const q = db.from('event_canonical_map').select('id, canonical_id, is_canonical').eq('is_canonical', false).order('id', { ascending: true }).limit(1000); return last ? q.gt('id', last) : q })
  const hides = everyRow<{ event_id: string }>('hidden pages', 'event_id', last => { const q = db.from('listing_hides').select('event_id').order('event_id', { ascending: true }).limit(1000); return last ? q.gt('event_id', last) : q })
  const [e, v, c, h, see_tickets, gigsberg, stubhub] = await Promise.all([events, venues, canonical, hides, loadCatalogue(db, 'see_tickets'), loadCatalogue(db, 'gigsberg'), loadCatalogue(db, 'stubhub')])
  const site: SiteData = { events: e, venues: v, canonical: c, hides: h.map(x => x.event_id) }, catalogues = { see_tickets, gigsberg, stubhub }, book = venueBook(v)
  return { site, book, catalogues, pages: toPages(site, catalogues, book), now }
}

// ── The matching job ─────────────────────────────────────────────────────────

export interface SellerRun {
  seller: Seller; reportOnly: boolean
  /** ok: everything read and written. partial: something was not; see problems. */
  outcome: 'ok' | 'partial'
  problems: string[]
  checked: number; kept: number; autoMatched: number; review: number; noMatch: number; errors: number
  /** Linked listings that do not fit their page: left as they are, for the repair list. */
  linkedButWrong: number
  relinked: number; pagesMoved: number; takenOff: number; noLongerListed: number
  links: { set: number; changed: number; cleared: number; samples: string[] }
  incomplete?: boolean; durationMs: number; memoryMb: number
  /** One line for each decision, in a report-only run. */
  lines?: string[]
}

export async function matchSeller(seller: Seller, options: { deadlineMs?: number; dryRun?: boolean; loaded?: SellerSite } = {}): Promise<SellerRun> {
  const t0 = Date.now(), live = sellerWritesOn() && !options.dryRun, db = sellerDb(live), late = () => !!options.deadlineMs && Date.now() > options.deadlineMs
  const s = options.loaded ?? await loadSellerSite(db), rows = s.catalogues[seller], held = s.pages.held
  const plan = planSeller(seller, toFeedRows(seller, rows, s.book, s.now), held), byId = new Map(held.map(h => [h.id, h]))
  const on = new Set(held.flatMap(h => h.offers.map(o => refKey(o.ref)))), isOn = (c: Change) => 'row' in c && on.has(refKey(c.row.ref))
  const run: SellerRun = { seller, reportOnly: !live, outcome: 'ok', problems: [...plan.problems], checked: rows.length, kept: plan.unchanged, autoMatched: 0, review: 0, noMatch: 0, errors: 0, linkedButWrong: 0, relinked: 0, pagesMoved: 0, takenOff: 0, noLongerListed: 0, links: { set: 0, changed: 0, cleared: 0, samples: [] }, durationMs: 0, memoryMb: 0 }
  const fail = (what: string) => { run.errors++; if (run.problems.length < 30) run.problems.push(what); console.error(`[seller-match] ${seller}: ${what}`) }
  for (const c of plan.changes) {
    if (c.kind === 'attach') run.autoMatched++
    else if (c.kind === 'review') { if (isOn(c)) run.linkedButWrong++; else run.review++ }
    else if (c.kind === 'create' || c.kind === 'skip') run.noMatch++
    else if (c.kind === 'say' && c.said === 'absent') run.noLongerListed++
  }
  const writes = plan.rejected ? [] : rowWrites(seller, rows, plan, s.pages, held), relinks = writes.filter(w => w.was === 'linked')
  run.relinked = relinks.length
  // A run that would undo many links at once is not believed: new links are still made, the old ones stay for a person.
  const stop = relinks.length > MAX_RELINKED
  if (stop) run.problems.push(`${relinks.length} existing links would be taken off or moved, over the limit of ${MAX_RELINKED}: none was`)
  const todo = stop ? writes.filter(w => w.was !== 'linked') : writes
  // Only the listing a page was made from changes that page.
  const moves = plan.changes.filter(c => c.kind === 'update').filter(c => { const h = byId.get(c.id)!; return !!h.ref && refKey(h.ref) === refKey(c.row.ref) }), offs = plan.changes.filter(c => c.kind === 'follow'), goingOff = offs.filter(c => isOff(c.claim.said))
  run.pagesMoved = moves.filter(c => c.fields.includes('start')).length; run.takenOff = Math.min(goingOff.length, MAX_FOLLOWED)
  if (goingOff.length > MAX_FOLLOWED) run.problems.push(`${goingOff.length} copies of cancelled shows, over the limit of ${MAX_FOLLOWED}: the rest next time`)
  for (const c of offs) if (!goingOff.includes(c)) run.problems.push(`for a person: ${c.why}: ${say(byId.get(c.id)!)}`)

  if (live) {
    const at = new Date().toISOString()
    for (let i = 0; i < todo.length; i += 25) {
      if (late()) { run.incomplete = true; run.problems.push(`stopped at the time limit: ${todo.length - i} listings left for the next run`); break }
      await Promise.all(todo.slice(i, i + 25).map(async w => {
        const { suggested, ...patch } = w.patch
        // Only if nobody changed the row since it was read.
        const q = db.from(TABLE[seller]).update({ ...patch, match_confidence: null, match_checked_at: at, ...(seller === 'gigsberg' ? { suggested_event_id: patch.match_status === 'review' ? suggested : null } : {}) }).eq('id', w.id)
        const { error } = await (w.from === null ? q.is('matched_event_id', null) : q.eq('matched_event_id', w.from))
        if (error) fail(`listing ${w.id} not written: ${error.message}`)
      }))
    }
    for (const c of moves) {
      const was = byId.get(c.id)!
      const { error } = await db.from('events').update({ source_url: c.row.url, ...(c.fields.includes('start') ? { start_date: c.row.start } : {}), updated_at: at }).eq('id', c.id).eq('start_date', was.start)
      if (error) fail(`page ${c.id} not moved with its show: ${error.message}`)
    }
    for (const c of goingOff.slice(0, MAX_FOLLOWED)) {
      const { data, error: unread } = await db.from('events').select('details').eq('id', c.id).maybeSingle()
      if (unread) { fail(`page ${c.id} not read: ${unread.message}`); continue }
      const details = { ...((data?.details as Record<string, unknown> | null) ?? {}), status_said: { said: c.claim.said, by: c.claim.from.split(':')[0], at, on: c.of } }
      const { error } = await db.from('events').update({ status: c.claim.said, details, updated_at: at }).eq('id', c.id).in('status', LIVE_EVENT_STATUSES)
      if (error) fail(`copy ${c.id} of a cancelled show still on sale: ${error.message}`)
    }
  }
  // The buttons follow the listings. In a report-only run, as they would be after the writes above.
  const changed = live ? undefined : new Map(todo.map(w => [w.id, w.patch]))
  const links = await sellerLinkWrites(db, seller, changed, new Set(live ? [] : goingOff.slice(0, MAX_FOLLOWED).map(c => c.id)))
  for (const w of links) { if (w.url === null) run.links.cleared++; else if (w.from === null) run.links.set++; else run.links.changed++; if (run.links.samples.length < 20) run.links.samples.push(`${w.url === null ? 'clear' : w.from === null ? 'set' : 'change'}: ${w.title}`) }
  if (live) for (let i = 0; i < links.length; i += 25) await Promise.all(links.slice(i, i + 25).map(async w => {
    const q = db.from('events').update({ [LINK_COLUMN[seller]]: w.url, ...(seller === 'stubhub' ? { stubhub_from: w.price } : {}) }).eq('id', w.id)
    const { error } = await (w.from === null ? q.is(LINK_COLUMN[seller], null) : q.eq(LINK_COLUMN[seller], w.from))   // only if nobody else changed it meanwhile
    if (error) fail(`button on ${w.id} not written: ${error.message}`)
  }))
  if (!live) run.lines = plan.changes.filter(c => c.kind !== 'say').map(c => `${c.kind}${isOn(c) ? ' (linked)' : ''}: ${'row' in c ? say(c.row) : say(byId.get(c.id)!)}${c.kind === 'attach' ? ` -> ${say(byId.get(c.id)!)}` : c.kind === 'review' ? ` -> ${c.ids.slice(0, 2).map(i => byId.has(i) ? say(byId.get(i)!) : i).join(' / ') || 'no page'}` : ''}${'why' in c ? ` (${c.why})` : ''}`)
  if (run.errors || plan.rejected || stop || run.incomplete) run.outcome = 'partial'
  run.durationMs = Date.now() - t0; run.memoryMb = Math.round(process.memoryUsage().rss / 1048576)
  console.log(`[seller-match] ${JSON.stringify({ ...run, lines: undefined })}`)
  return run
}

async function sellerLinkWrites(db: Loose, seller: Seller, changed: Map<string, RowWrite['patch']> | undefined, off: Set<string>): Promise<LinkWrite[]> {
  const col = LINK_COLUMN[seller], priced = seller === 'stubhub', now = new Date().toISOString()
  const rows = (await everyRow<LinkRow & { min_price_usd?: number | null }>(`the ${seller} links`, 'id', last => { const q = db.from(TABLE[seller]).select(`id, url, event_time, matched_event_id, match_status, gone_at${priced ? ', min_price_usd' : ''}`).gte('event_date', ukToday()).order('id', { ascending: true }).limit(1000); return last ? q.gt('id', last) : q }))
    .map(r => ({ ...r, id: String(r.id), price: priced ? poundsFrom(r.min_price_usd ?? null) : null, ...(changed?.get(String(r.id)) ?? {}) }))
  const columns = `id, title, start_date, status, url:${col}${priced ? ', price:stubhub_from' : ''}`
  const known = new Map((await everyRow<LinkEvent>('the events with a button', 'id', last => { const q = db.from('events').select(columns).gte('start_date', now).not(col, 'is', null).order('id', { ascending: true }).limit(1000); return last ? q.gt('id', last) : q })).map(e => [e.id, e]))
  const missing = linkedEventIds(rows).filter(id => !known.has(id))
  for (let i = 0; i < missing.length; i += 150) {
    const { data, error } = await db.from('events').select(columns).in('id', missing.slice(i, i + 150)) as { data: LinkEvent[] | null; error: { message: string } | null }
    if (error) throw new Error(`could not read the linked events: ${error.message}`)
    for (const e of data ?? []) known.set(e.id, e)
  }
  return linkWrites(rows, [...known.values()].filter(e => !off.has(e.id)), priced, now)
}

/** The plan for one listing a person wants a page for: whether we hold that performance already. */
export function findHeldPage(s: SellerSite, seller: Seller, row: SellerRow): { on: HeldPerformance } | { off: HeldPerformance; why: string } | null {
  const feed: FeedRow[] = toFeedRows(seller, [{ ...row, match_status: 'pending', matched_event_id: null }], s.book, s.now)
  if (!feed.length) return null
  const held = s.pages.held.map(h => ({ ...h, offers: h.offers.filter(o => refKey(o.ref) !== refKey(feed[0].ref)) })), c = planSeller(seller, feed, held, { only: true }).changes.find(x => 'row' in x), byId = new Map(held.map(h => [h.id, h]))
  if (c?.kind === 'attach') return { on: byId.get(c.id)! }
  const off = c?.kind === 'review' ? c.ids.map(i => byId.get(i)).find(h => h && isOff(h.status)) : undefined
  return off && c?.kind === 'review' ? { off, why: c.why } : null
}
