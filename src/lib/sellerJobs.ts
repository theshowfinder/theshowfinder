// The seller jobs: See Tickets, Gigsberg and StubHub listings put on the right page, or sent to a person. One job for all
// three; what belongs where is decided by feedReconcile.ts, never here. feedEventImport.ts makes the new pages.
//
// REPORT-ONLY UNTIL SWITCHED ON. Everything is read and compared as usual and the plan is returned, but nothing is
// written, unless SELLER_IMPORT is "live" in the environment. The switch in feed_import_state still holds as well.
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllPages } from '@/lib/pagedFetch'
import { LIVE_EVENT_STATUSES } from '@/lib/listedEvents'
import { readOnlyDb } from '@/lib/readOnlyDb'
import { isOff, type Change, type FeedRow, type HeldPerformance } from '@/lib/feedReconcile'
import { refKey } from '@/lib/performanceIdentity'
import { decideWrites, LINK_COLUMN, say, type LinkRow } from '@/lib/sellerLinks'
import { planSeller, toFeedRows, toPages, venueBook, type Pages, type Seller, type SellerRow, type SiteData, type SiteEvent, type SiteVenue, type VenueBook } from '@/lib/sellerPages'
import { ukToday } from '@/lib/ukTime'
import { londonToUtcIso } from '@/lib/feedImportRules'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Loose = any
export const sellerWritesOn = () => process.env.SELLER_IMPORT === 'live'
/** The client for a run: one that cannot write, in a report-only run. */
export const sellerDb = (live: boolean): Loose => live ? createAdminClient() : readOnlyDb(createAdminClient())

export const TABLE: Record<Seller, string> = { see_tickets: 'see_tickets_catalogue_events', gigsberg: 'gigsberg_catalogue_events', stubhub: 'stubhub_catalogue_events' }
const COLUMNS: Record<Seller, string> = {
  see_tickets: 'id, name, event_date, event_time, venue, city, url, matched_event_id, match_status, match_reason, last_seen_at, address:venue_address, act1:primary_artist, act2:second_artist, kind:genre',
  gigsberg: 'id, name, event_date, event_time, venue, city, url, matched_event_id, match_status, match_reason, last_seen_at, act1:performer1, act2:performer2, kind:type_name, subKind:sub_type',
  stubhub: 'id, name, event_date, event_time, venue, city, url, matched_event_id, match_status, match_reason, last_seen_at, act1:parent_name, kind:category, price:min_price_usd',
}

/**
 * Every row by id, checked against how many there are. Throws when it cannot all be read: a row we failed to see must not
 * look like no row.
 */
async function everyRow<T>(db: Loose, table: string, columns: string, what: string, where: (q: Loose) => Loose = q => q, key = 'id'): Promise<T[]> {
  const { count, error: uncounted } = await where(db.from(table).select(key, { count: 'exact', head: true }))
  if (uncounted || count === null || count === undefined) throw new Error(`could not count ${what}: ${uncounted?.message ?? 'no answer'}`)
  const out: T[] = []
  for (let last: string | null = null; ;) {
    const q: Loose = where(db.from(table).select(columns)).order(key, { ascending: true }).limit(1000)
    const { data, error }: { data: T[] | null; error: { message: string } | null } = await (last === null ? q : q.gt(key, last))
    if (error) throw new Error(`could not read ${what}: ${error.message}`)
    if (!data?.length) break
    out.push(...data)
    last = String((data.at(-1) as Record<string, unknown>)[key])
  }
  if (out.length < count) throw new Error(`read only ${out.length} of ${count} rows of ${what}`)
  return out
}

export async function loadCatalogue(db: Loose, seller: Seller): Promise<SellerRow[]> {
  type Raw = Omit<SellerRow, 'acts' | 'seen'> & { act1: string | null; act2?: string | null; last_seen_at: string | null }
  const today = ukToday()
  const rows = await everyRow<Raw>(db, TABLE[seller], COLUMNS[seller], `the ${seller} catalogue`, q => q.is('gone_at', null).gte('event_date', today))
  // The seller's text is long, and only a start late at night needs it.
  const text = new Map<string, string | null>()
  if (seller === 'see_tickets') for (const r of await fetchAllPages<{ id: string; feed_description: string | null }>((a, b) => db.from(TABLE[seller]).select('id, feed_description').is('gone_at', null).gte('event_date', today).gte('event_time', '22:45').order('id', { ascending: true }).range(a, b))) text.set(String(r.id), r.feed_description)
  return rows.map(({ act1, act2, last_seen_at, ...r }) => ({ ...r, id: String(r.id), acts: [act1, act2 ?? null], seen: last_seen_at, text: text.get(String(r.id)) ?? null }))
}

/** Listings a seller dropped for dates still to come: a button may still hold their address. */
const loadGone = (db: Loose, seller: Seller) => everyRow<LinkRow>(db, TABLE[seller], 'id, url, event_time, matched_event_id, match_status, gone_at', `the ${seller} listings that are gone`, q => q.not('gone_at', 'is', null).gte('event_date', ukToday())).then(rows => rows.map(r => ({ ...r, id: String(r.id) })))

export interface SellerSite { site: SiteData; book: VenueBook; catalogues: Record<Seller, SellerRow[]>; pages: Pages; now: string }
export async function loadSellerSite(db: Loose): Promise<SellerSite> {
  const now = new Date().toISOString(), today = londonToUtcIso(ukToday(), null)   // from the start of today: a show that began an hour ago still has its links
  const events = everyRow<SiteEvent>(db, 'events', 'id, title, slug, source, source_url, ticketmaster_id, status, start_date, doors_time, merged_into, is_addon, category, venue_id, see_tickets_affiliate_url, gigsberg_affiliate_url, stubhub_url, stubhub_from, gone:details->>removed_from_ticketmaster_at, kick:details->>kickoff_source, said:details->status_said', 'our events', q => q.gte('start_date', today))
  const venues = everyRow<SiteVenue>(db, 'venues', 'id, name, city, postcode, lat, lng, dup:details->>duplicate_of, aliases:details->aliases', 'our venues')
  const canonical = everyRow<SiteData['canonical'][number]>(db, 'event_canonical_map', 'id, canonical_id, is_canonical', 'which pages are copies', q => q.eq('is_canonical', false))
  const hides = everyRow<{ event_id: string }>(db, 'listing_hides', 'event_id', 'hidden pages', undefined, 'event_id')
  const [e, v, c, h, see_tickets, gigsberg, stubhub] = await Promise.all([events, venues, canonical, hides, loadCatalogue(db, 'see_tickets'), loadCatalogue(db, 'gigsberg'), loadCatalogue(db, 'stubhub')])
  const site: SiteData = { events: e, venues: v, canonical: c, hides: h.map(x => x.event_id) }, catalogues = { see_tickets, gigsberg, stubhub }, book = venueBook(v)
  return { site, book, catalogues, pages: toPages(site, catalogues, book), now }
}

// ── The matching job ─────────────────────────────────────────────────────────

export interface SellerRun {
  seller: Seller; reportOnly: boolean
  /** ok: everything read and written. partial: some of it was not. failed: nothing was written, on purpose. See problems. */
  outcome: 'ok' | 'partial' | 'failed'
  problems: string[]
  checked: number; kept: number; autoMatched: number; review: number; noMatch: number; errors: number
  /** Linked listings that do not fit their page: left as they are, for the repair list. */
  linkedButWrong: number
  relinked: number; pagesMoved: number; takenOff: number; noLongerListed: number
  /** before and after: events with this seller's button. After a run that was not finished, as planned. */
  links: { before: number; after: number; set: number; changed: number; cleared: number; priceOnly: number; samples: string[] }
  /** What was planned but not written, by kind. */
  notWritten: { listings: number; pages: number; cancellations: number; buttons: number }
  incomplete?: boolean; durationMs: number; memoryMb: number
  /** One line for each decision, in a report-only run. */
  lines?: string[]
}

export async function matchSeller(seller: Seller, options: { deadlineMs?: number; dryRun?: boolean; loaded?: SellerSite } = {}): Promise<SellerRun> {
  const t0 = Date.now(), live = sellerWritesOn() && !options.dryRun, db = sellerDb(live)
  const s = options.loaded ?? await loadSellerSite(db), rows = s.catalogues[seller], held = s.pages.held, gone = await loadGone(db, seller)
  const plan = planSeller(seller, toFeedRows(seller, rows, s.book, s.now), held), byId = new Map(held.map(h => [h.id, h]))
  // Everything that would change, buttons included, before anything does.
  const w = decideWrites(seller, rows, gone, plan, s.pages, held, s.site.events, s.now), col = LINK_COLUMN[seller]
  const on = new Set(held.flatMap(h => h.offers.map(o => refKey(o.ref)))), isOn = (c: Change) => 'row' in c && on.has(refKey(c.row.ref))
  const before = s.site.events.filter(e => e[col]).length, cleared = w.buttons.filter(b => b.from !== null && b.url === null).length, set = w.buttons.filter(b => b.from === null && b.url !== null).length, changed = w.affected.buttons - cleared
  const run: SellerRun = {
    seller, reportOnly: !live, outcome: 'ok', problems: [...new Set([...plan.problems, ...w.notes, ...(w.stop ? [w.stop] : [])])], checked: rows.length, kept: plan.unchanged, autoMatched: 0, review: 0, noMatch: 0, errors: 0, linkedButWrong: 0,
    relinked: w.affected.links, pagesMoved: w.moves.filter(c => c.fields.includes('start')).length, takenOff: w.off.length, noLongerListed: 0,
    links: { before, after: w.stop ? before : before + set - cleared, set, changed, cleared, priceOnly: w.buttons.length - set - cleared - changed, samples: w.buttons.slice(0, 20).map(b => `${b.url === null ? 'clear' : b.from === null ? 'set' : b.url === b.from ? 'price' : 'change'}: ${b.title}`) },
    notWritten: { listings: 0, pages: 0, cancellations: 0, buttons: 0 }, durationMs: 0, memoryMb: 0,
  }
  for (const c of plan.changes) {
    if (c.kind === 'attach') run.autoMatched++
    else if (c.kind === 'review') { if (isOn(c)) run.linkedButWrong++; else run.review++ }
    else if (c.kind === 'create' || c.kind === 'skip') run.noMatch++
    else if (c.kind === 'say' && c.said === 'absent') run.noLongerListed++
  }

  if (live && !w.stop) {
    const at = new Date().toISOString(), late = () => !!options.deadlineMs && Date.now() > options.deadlineMs
    /** Pages whose listing or date did not get written: their button would say something the page does not. */
    const unsure = new Set<string>()
    /** One kind of write, in small batches, each checked against the deadline. `one` gives back what went wrong, if anything. */
    const phase = async <T>(kind: keyof SellerRun['notWritten'], list: T[], size: number, pagesOf: (x: T) => Array<string | null>, one: (x: T) => Promise<string | null>) => {
      for (let i = 0; i < list.length; i += size) {
        if (late()) {
          const rest = list.slice(i)
          run.incomplete = true; run.notWritten[kind] += rest.length; run.problems.push(`stopped at the time limit: ${rest.length} ${kind} left for the next run`)
          for (const x of rest) for (const p of pagesOf(x)) if (p) unsure.add(p)
          return
        }
        await Promise.all(list.slice(i, i + size).map(async x => {
          const wrong = await one(x)
          if (wrong === null) return
          run.notWritten[kind]++
          for (const p of pagesOf(x)) if (p) unsure.add(p)
          if (!wrong) return   // somebody changed it since it was read: theirs stands, and the next run looks again
          run.errors++; if (run.problems.length < 30) run.problems.push(wrong); console.error(`[seller-match] ${seller}: ${wrong}`)
        }))
      }
    }
    type Wrote = { data: unknown[] | null; error: { message: string } | null }
    const said = ({ data, error }: Wrote, what: string) => error ? `${what}: ${error.message}` : data?.length ? null : ''
    // A cancelled show comes off sale first: it is the one that costs someone money.
    await phase('cancellations', w.off, 5, c => [c.id], async c => {
      const { data, error: unread } = await db.from('events').select('details').eq('id', c.id).maybeSingle()
      if (unread) return `page ${c.id} not read: ${unread.message}`
      const details = { ...((data?.details as Record<string, unknown> | null) ?? {}), status_said: { said: c.claim.said, by: c.claim.from.split(':')[0], at, on: c.of } }
      return said(await db.from('events').update({ status: c.claim.said, details, updated_at: at }).eq('id', c.id).in('status', LIVE_EVENT_STATUSES).select('id'), `copy ${c.id} of a cancelled show still on sale`)
    })
    await phase('pages', w.moves, 5, c => [c.id], async c => said(await db.from('events').update({ source_url: c.row.url, ...(c.fields.includes('start') ? { start_date: c.row.start } : {}), updated_at: at }).eq('id', c.id).eq('start_date', byId.get(c.id)!.start).select('id'), `page ${c.id} not moved with its show`))
    // A listing is not tied to a page that did not move with it: it waits for the next run.
    const ready = w.rows.filter(x => !unsure.has(x.patch.matched_event_id ?? ''))
    run.notWritten.listings += w.rows.length - ready.length
    await phase('listings', ready, 25, x => [x.from, x.patch.matched_event_id], async x => {
      const { suggested, ...patch } = x.patch
      const q = db.from(TABLE[seller]).update({ ...patch, match_confidence: null, match_checked_at: at, ...(seller === 'gigsberg' ? { suggested_event_id: patch.match_status === 'review' ? suggested : null } : {}) }).eq('id', x.id)
      return said(await (x.from === null ? q.is('matched_event_id', null) : q.eq('matched_event_id', x.from)).select('id'), `listing ${x.id} not written`)
    })
    // The buttons follow the listings, and only those that were written.
    const sure = w.buttons.filter(b => !unsure.has(b.id))
    run.notWritten.buttons += w.buttons.length - sure.length
    await phase('buttons', sure, 25, () => [], async b => {
      const q = db.from('events').update({ [col]: b.url, ...(seller === 'stubhub' ? { stubhub_from: b.price } : {}) }).eq('id', b.id)
      return said(await (b.from === null ? q.is(col, null) : q.eq(col, b.from)).select('id'), `button on ${b.id} not written`)
    })
  }
  if (!live) run.lines = plan.changes.filter(c => c.kind !== 'say').map(c => `${c.kind}${isOn(c) ? ' (linked)' : ''}: ${'row' in c ? say(c.row) : say(byId.get(c.id)!)}${c.kind === 'attach' ? ` -> ${say(byId.get(c.id)!)}` : c.kind === 'review' ? ` -> ${c.ids.slice(0, 2).map(i => byId.has(i) ? say(byId.get(i)!) : i).join(' / ') || 'no page'}` : ''}${'why' in c ? ` (${c.why})` : ''}`)
  run.outcome = w.stop ? 'failed' : run.errors || run.incomplete ? 'partial' : 'ok'
  run.durationMs = Date.now() - t0; run.memoryMb = Math.round(process.memoryUsage().rss / 1048576)
  console.log(`[seller-match] ${JSON.stringify({ ...run, lines: undefined })}`)
  return run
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
