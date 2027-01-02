// Pages for shows Gigsberg, See Tickets or StubHub list and the site does not have. Which listings those are is decided by
// the shared planner (feedReconcile.ts through sellerPages.ts), never here: this file only builds the page.
//
// REPORT-ONLY UNTIL SWITCHED ON: nothing is written unless SELLER_IMPORT is "live" in the environment (sellerJobs.ts).
// feed_import_state then still decides per seller: off = does nothing, dry = counts only, live = makes pages.
// See Tickets is read first, so a show two sellers list gets the page of the one that sells it at face value. Our cities
// first, then soonest, so the limit on new pages is spent on the most useful ones. A Gigsberg show is checked for tickets
// right before its page is made, so no page is ever created with a dead ticket route.
import { searchGigsbergAffiliateListings } from '@/lib/gigsbergAffiliate'
import { createAdminClient } from '@/lib/supabase/admin'
import { fallbackEventImage, inferEventCategory } from '@/lib/eventImages'
import { CITIES } from '@/lib/cities'
import { isOffStatus } from '@/lib/listingState'
import { applyChanges, type Change, type FeedRow as PlannedRow } from '@/lib/feedReconcile'
import { londonDay, refKey } from '@/lib/performanceIdentity'
import { canonicalVenueId } from '@/lib/venueAlias'
import { cleanFeedDescription, eveningFix, feedCategory, feedPriceFrom, gigsbergImageIsFor, londonToUtcIso, postcodeFrom, resolveFeedCity, slugify, type FeedRow } from '@/lib/feedImportRules'
import { findHeldPage, loadSellerSite, sellerDb, sellerWritesOn, TABLE, type Loose, type SellerSite } from '@/lib/sellerJobs'
import { say } from '@/lib/sellerLinks'
import { planSeller, SELLERS, toFeedRows, type Seller, type SellerRow } from '@/lib/sellerPages'
import { poundsFrom } from '@/lib/stubhubPrice'
import { ukToday } from '@/lib/ukTime'

type Mode = 'off' | 'dry' | 'live'

/** New pages in one run, all sellers together. feed_import_state.max_per_run can lower it, not raise it. */
export const MAX_NEW_PAGES = 100
/** Gigsberg ticket checks in one run. Shows with no tickets are checked again on later runs. */
const MAX_TICKET_CHECKS = 300

export interface PlatformImportStats {
  /** Listings with no page that the planner had to place. */
  candidates: number
  /** Of those, the ones that need a new page. */
  eligible: number
  skipped: Record<string, number>
  wouldImport: number
  imported: number
  errors: number
  sample: string[]
}

export interface FeedImportResult {
  /** 'live' when pages can be made for any seller; per-seller modes below. 'dry' in every report-only run. */
  mode: Mode
  reportOnly: boolean
  gigsbergMode: Mode
  seeTicketsMode: Mode
  stubhubMode: Mode
  /** partial: something failed or was not reached; see problems. A full day's limit of new pages is not a failure. */
  status: 'disabled' | 'complete' | 'partial'
  maxPerRun: number
  gigsberg: PlatformImportStats
  see_tickets: PlatformImportStats
  stubhub: PlatformImportStats
  problems: string[]
  durationMs: number
  memoryMb: number
  /** Every page that would be made, in a report-only run. */
  lines?: string[]
}

const OUR_CITIES = new Set(CITIES.map(c => c.name))
const emptyStats = (): PlatformImportStats => ({ candidates: 0, eligible: 0, skipped: {}, wouldImport: 0, imported: 0, errors: 0, sample: [] })
const bump = (s: PlatformImportStats, key: string) => { s.skipped[key] = (s.skipped[key] ?? 0) + 1 }

// Map coordinates for a new venue from its postcode (postcodes.io: free, no key). Lets the city pages' "Around <city>"
// section place it by distance. Any failure just leaves the venue without coordinates.
async function postcodeLocation(postcode: string | null): Promise<{ lat: number; lng: number } | null> {
  if (!postcode) return null
  const controller = new AbortController()
  const t = setTimeout(() => controller.abort(), 3000)
  try {
    const res = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(postcode)}`, { signal: controller.signal })
    if (!res.ok) return null
    const body = await res.json() as { result?: { latitude?: number | null; longitude?: number | null } }
    const lat = body.result?.latitude, lng = body.result?.longitude
    return typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : null
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}

/** The venue a new page goes under: the one the planner found, else a new record. */
async function venueFor(db: Loose, known: string | null | undefined, venue: string, city: string, address: string | null = null): Promise<string> {
  if (known) return (await canonicalVenueId(db, known))!
  const slug = slugify(`${venue}-${city}`)
  const { data: bySlug, error: unread } = await db.from('venues').select('id').eq('slug', slug).maybeSingle()
  if (unread) throw new Error(`venue not read: ${unread.message}`)
  if (bySlug?.id) return (await canonicalVenueId(db, bySlug.id as string))!
  const postcode = postcodeFrom(address)
  const where = await postcodeLocation(postcode)
  const { data, error } = await db.from('venues').insert({
    name: venue, slug, address: address ?? `${venue}, ${city}`, postcode: postcode ?? '', city, country: 'GB',
    ...(where ? { lat: where.lat, lng: where.lng } : {}),
  }).select('id').single()
  if (error || !data) throw new Error(error?.message ?? 'Could not create venue')
  return data.id as string
}

// Links the show to its act, creating the act when we do not have it yet. A new act gets the feed's photo when
// there is one (Gigsberg performer photos), so its artist page is not a blank. Existing acts are never changed.
async function linkArtist(db: Loose, eventId: string, name: string | null, photoForNew: string | null = null): Promise<string | null> {
  const clean = (name ?? '').trim()
  if (clean.length < 2 || clean.length > 80) return null
  const slug = slugify(clean)
  if (!slug) return null
  const { data: existing, error: unread } = await db.from('artists').select('id, image_url, merged_into').eq('slug', slug).maybeSingle()
  if (unread) throw new Error(`act not read: ${unread.message}`)
  // A merged duplicate (migration 147): link the act's kept record instead.
  let id = (existing?.merged_into ?? existing?.id) as string | undefined
  if (!id) {
    const { data, error } = await db.from('artists').insert({ name: clean, slug, ...(photoForNew ? { image_url: photoForNew } : {}) }).select('id').single()
    if (error || !data) throw new Error(`act not written: ${error?.message ?? 'no record'}`)
    id = data.id as string
  }
  const { error } = await db.from('event_artists').insert({ event_id: eventId, artist_id: id, is_headliner: true, order: 0 })
  if (error && error.code !== '23505') throw new Error(`act not linked: ${error.message}`)   // 23505: linked already, on a run cut short
  return (existing?.image_url as string | null | undefined) ?? null
}

// type_name / sub_type: Gigsberg's own category ("Sport" / "Football"), generated columns (migration 086).
interface GigsbergRow extends FeedRow { id: number; event_time: string | null; performer1: string | null; type_name: string | null; sub_type: string | null; image_url: string | null }
// event_time: the show's local start time from the feed ("19:30"), a generated column (migration 086).
// venue_address: the feed's full address (generated column, migration 086), used to place the show in the right city.
// feed_description / search_price / min_price / max_price: the seller's own text and face-value prices.
interface SeeTicketsRow extends FeedRow { id: string; event_time: string | null; venue_address: string | null; primary_artist: string | null; second_artist: string | null; feed_description: string | null; search_price: string | null; min_price: string | number | null; max_price: string | number | null }

// StubHub catalog row (stubhub_catalogue_events). parent_name is the act StubHub files the show under.
interface StubHubRow extends FeedRow { id: string; event_time: string | null; parent_name: string | null; category: string | null; labels: string[] | null; image_url: string | null; min_price_usd: number | string | null;  }

// StubHub's own type, with comedy picked out of the labels ("Comedy" sits under theater).
function stubhubCategory(row: StubHubRow): 'concert' | 'theatre' | 'comedy' | 'sports' | null {
  const labels = (row.labels ?? []).join(' ').toLowerCase()
  if (/\bcomedy\b/.test(labels)) return 'comedy'
  if (row.category === 'concerts') return 'concert'
  if (row.category === 'sports') return 'sports'
  if (row.category === 'theater') return 'theatre'
  return null
}

// StubHub names many shows "<Act> <City>" ("Dominum Bristol"): the page title drops the town.
export function stubhubTitle(name: string, city: string | null | undefined): string {
  const c = (city ?? '').trim()
  if (c && name.toLowerCase().endsWith(` ${c.toLowerCase()}`)) {
    const t = name.slice(0, name.length - c.length - 1).trim()
    if (t.length >= 2) return t
  }
  return name
}

// Gigsberg performer photos live on gigsberg.com and redirect to www; store the final address.
function gigsbergImage(url: string | null): string | null {
  if (!url || !/^https:\/\/(www\.)?gigsberg\.com\/files\/images\//i.test(url)) return null
  return url.replace(/^https:\/\/gigsberg\.com\//i, 'https://www.gigsberg.com/')
}

type FullRow = GigsbergRow & SeeTicketsRow & StubHubRow & { gone_at: string | null; matched_event_id: string | null; match_status: string; inventory_status?: string | null }

/** What each seller's page says. The address of the ticket button is the seller's own, tracking and all, untouched. */
function pageFields(seller: Seller, row: FullRow, city: string) {
  if (seller === 'see_tickets') {
    const category = feedCategory('see_tickets', row.genre) ?? inferEventCategory(row.name)
    const from = feedPriceFrom(row.min_price, row.search_price), top = feedPriceFrom(row.max_price, null)
    return {
      // See Tickets' feed picture is a 70px thumbnail, too small to use.
      act: row.primary_artist || row.second_artist, feedImage: null, actPhoto: null,
      event: {
        title: row.name, slug: `${slugify(`${row.name}-${row.event_date}-${city}`)}-${slugify(row.id).slice(0, 24)}`, category,
        description: cleanFeedDescription(row.feed_description) ?? `Live event in ${city}. Check See Tickets for current ticket availability.`,
        price_from: from, price_to: from != null && top != null && top > from ? top : null,
        start_date: londonToUtcIso(row.event_date!, eveningFix(row.event_time, { category, title: row.name, venue: row.venue })), see_tickets_affiliate_url: row.url,
      },
    }
  }
  if (seller === 'gigsberg') {
    const feedImage = gigsbergImage(row.image_url)
    return {
      // Gigsberg often files a match under one team's photo ("Leeds United vs Tottenham Hotspur" comes with Tottenham's),
      // so a new act only gets the feed photo when its file name is that performer's.
      act: row.performer1, feedImage, actPhoto: gigsbergImageIsFor(feedImage, row.performer1) ? feedImage : null,
      event: {
        title: row.name, slug: `${slugify(`${row.name}-${row.event_date}-${city}`)}-${row.id}`, category: feedCategory('gigsberg', row.type_name, row.sub_type) ?? inferEventCategory(row.name),
        description: `Live event in ${city}. Check Gigsberg for current ticket availability.`,
        start_date: londonToUtcIso(row.event_date!, row.event_time), gigsberg_affiliate_url: row.url, gigsberg_inventory_status: 'available',
      },
    }
  }
  // StubHub's affiliate terms (newsletter, 18 Dec 2026): 'Using images from any of our websites is not allowed.' So pages
  // made from its catalogue take the act's own photo or the category picture.
  const title = stubhubTitle(row.name, row.city)
  return {
    act: row.parent_name, feedImage: null, actPhoto: null,
    event: {
      title, slug: `${slugify(`${title}-${row.event_date}-${city}`)}-sh${row.id}`, category: stubhubCategory(row) ?? inferEventCategory(title),
      description: `Live event in ${city}. Check StubHub for current ticket availability and prices.`,
      start_date: londonToUtcIso(row.event_date!, row.event_time), stubhub_url: row.url, stubhub_from: poundsFrom(row.min_price_usd),
    },
  }
}

const NAME: Record<Seller, string> = { see_tickets: 'See Tickets feed', gigsberg: 'Gigsberg catalogue', stubhub: 'StubHub catalog' }

/** The page already made from this listing stands in the way: for a person, unless it is this very performance. */
class AlreadyMade extends Error {}

/**
 * Makes the page and ties the listing to it. Safe to be cut short anywhere: the page is complete once inserted, and a
 * listing that does not know its page yet is found again by the page's own source address.
 */
async function createPage(db: Loose, seller: Seller, row: FullRow, city: string, venueId: string | null | undefined): Promise<string> {
  const { act, feedImage, actPhoto, event } = pageFields(seller, row, city)
  const venue_id = await venueFor(db, venueId, row.venue!, city, seller === 'see_tickets' ? row.venue_address : null)
  const fallback = feedImage ?? fallbackEventImage(event.category, event.title)
  const { data, error } = await db.from('events').insert({ ...event, venue_id, currency: 'GBP', source: seller, source_url: row.url, status: 'upcoming', image_url: fallback }).select('id').single()
  let id = data?.id as string | undefined
  if (error?.code === '23505') {
    const { data: was, error: unread } = await db.from('events').select('id, status, start_date, merged_into').eq('source_url', row.url).maybeSingle()
    if (unread) throw new Error(unread.message)
    if (!was || was.merged_into || isOffStatus(was.status) || londonDay(was.start_date) !== row.event_date) throw new AlreadyMade(was ? `a page made from this listing exists already: ${was.merged_into ? 'merged into another' : was.status}, ${londonDay(was.start_date)}` : error.message)
    id = was.id as string
  } else if (error || !id) throw new Error(error?.message ?? 'Could not create event')
  const photo = await linkArtist(db, id!, act, actPhoto)
  if (photo) await must('the page picture', db.from('events').update({ image_url: photo }).eq('id', id))
  await must('the listing', db.from(TABLE[seller]).update({ matched_event_id: id, match_status: 'approved_new', match_reason: `Imported automatically from the ${NAME[seller]}`, match_checked_at: new Date().toISOString(), ...(seller === 'gigsberg' ? { image_status: photo ? 'artist_image' : feedImage ? 'feed_image' : 'branded_fallback' } : {}) }).eq('id', row.id))
  return id!
}
async function must(what: string, q: PromiseLike<{ error: { message: string } | null }>) { const { error } = await q; if (error) throw new Error(`${what} not written: ${error.message}`) }

/** Whether Gigsberg has tickets for it right now, noted on the listing. */
async function hasTickets(db: Loose, id: string | number): Promise<boolean> {
  const inv = await searchGigsbergAffiliateListings({ event_id: Number(id), currency_code: 'GBP' })
  await must('the ticket check', db.from(TABLE.gigsberg).update({ inventory_status: inv.total > 0 ? 'available' : 'no_inventory', inventory_checked_at: new Date().toISOString() }).eq('id', id))
  return inv.total > 0
}

async function fullRows(db: Loose, seller: Seller, ids: string[]): Promise<Map<string, FullRow>> {
  const out = new Map<string, FullRow>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.from(TABLE[seller]).select('*').in('id', ids.slice(i, i + 100)) as { data: FullRow[] | null; error: { message: string } | null }
    if (error) throw new Error(`could not read ${TABLE[seller]}: ${error.message}`)
    for (const r of data ?? []) out.set(String(r.id), r)
  }
  return out
}

export async function importFeedEvents(opts: { deadlineMs: number; dryRun?: boolean }): Promise<FeedImportResult> {
  const started = Date.now(), on = sellerWritesOn() && !opts.dryRun
  const reader = sellerDb(false)
  const { data: state, error: unread } = await reader.from('feed_import_state').select('mode, max_per_run, gigsberg_mode, see_tickets_mode, stubhub_mode').eq('id', 1).maybeSingle() as { data: { mode: Mode; max_per_run: number; gigsberg_mode: Mode | null; see_tickets_mode: Mode | null; stubhub_mode: Mode | null } | null; error: { message: string } | null }
  if (unread) throw new Error(`could not read the import switch: ${unread.message}`)
  const base: Mode = state?.mode ?? 'dry', as = (m: Mode): Mode => m === 'live' && !on ? 'dry' : m
  const modes: Record<Seller, Mode> = { see_tickets: as(state?.see_tickets_mode ?? base), gigsberg: as(state?.gigsberg_mode ?? base), stubhub: as(state?.stubhub_mode ?? 'dry') }
  const all = Object.values(modes), mode: Mode = all.includes('live') ? 'live' : all.every(m => m === 'off') ? 'off' : 'dry'
  const maxPerRun = Math.min(state?.max_per_run ?? MAX_NEW_PAGES, MAX_NEW_PAGES)
  const result: FeedImportResult = { mode, reportOnly: !on, gigsbergMode: modes.gigsberg, seeTicketsMode: modes.see_tickets, stubhubMode: modes.stubhub, status: 'complete', maxPerRun, gigsberg: emptyStats(), see_tickets: emptyStats(), stubhub: emptyStats(), problems: [], durationMs: 0, memoryMb: 0 }
  if (mode === 'off') { result.status = 'disabled'; return result }
  const db = sellerDb(mode === 'live'), site = await loadSellerSite(db)
  const lines: string[] = [], problem = (s: PlatformImportStats | null, what: string) => { if (s) s.errors++; result.status = 'partial'; if (result.problems.length < 30) result.problems.push(what); console.error('[feed-import]', what) }
  let held = site.pages.held, made = 0, checks = 0, stopped = false
  for (const seller of SELLERS) {
    if (modes[seller] === 'off') continue
    const s = result[seller], live = modes[seller] === 'live', plan = planSeller(seller, toFeedRows(seller, site.catalogues[seller], site.book, site.now), held)
    if (plan.rejected) { problem(s, `${seller}: ${plan.problems.at(-1)}`); continue }
    const onPage = new Set(held.flatMap(h => h.offers.map(o => refKey(o.ref))))
    for (const c of plan.changes) {
      if (!('row' in c) || onPage.has(refKey(c.row.ref))) continue
      s.candidates++
      if (c.kind === 'skip') bump(s, c.why); else if (c.kind === 'review') bump(s, 'needs_review'); else if (c.kind === 'attach') bump(s, 'fits_a_page')
    }
    const creates = plan.changes.filter(c => c.kind === 'create'), ours = (r: PlannedRow) => OUR_CITIES.has(r.venue.city ?? '')
    creates.sort((a, b) => Number(ours(b.row)) - Number(ours(a.row)))   // stable: soonest first within each
    s.eligible = creates.length
    const full = await fullRows(db, seller, creates.map(c => c.row.ref.id)), refused = new Set<Change>()   // refused: Gigsberg has no tickets, so another seller may have the page
    for (const c of creates) {
      const row = full.get(c.row.ref.id), line = say(c.row)
      if (!live) {
        // Nothing is asked of Gigsberg in a report: what it said at the last check stands in for it.
        if (seller === 'gigsberg' && row?.inventory_status === 'no_inventory') { bump(s, 'no_inventory'); refused.add(c); continue }
        if (made >= maxPerRun) { bump(s, 'over_the_limit'); continue }
        made++; s.wouldImport++; lines.push(`${seller}: ${line}`)
        if (s.sample.length < 12) s.sample.push(line)
        continue
      }
      if (made >= maxPerRun) { bump(s, 'over_the_limit'); continue }
      if (Date.now() > opts.deadlineMs) { if (!stopped) problem(null, 'stopped at the time limit; the rest next time'); stopped = true; bump(s, 'not_reached'); continue }
      // Read again just now: somebody may have linked or hidden it, or the feed dropped it.
      if (!row || row.gone_at || row.matched_event_id || row.match_status === 'rejected') { bump(s, 'changed_meanwhile'); continue }
      try {
        if (seller === 'gigsberg') {
          if (checks >= MAX_TICKET_CHECKS) { bump(s, 'not_checked_for_tickets'); continue }
          checks++
          if (!await hasTickets(db, row.id)) { bump(s, 'no_inventory'); refused.add(c); continue }
        }
        await createPage(db, seller, row, c.row.venue.city!, c.row.venue.id)
        made++; s.imported++
        if (s.sample.length < 12) s.sample.push(line)
      } catch (e) {
        // Not taken off the list for the next seller: part of it may have been written.
        if (e instanceof AlreadyMade) {
          bump(s, 'needs_review')
          const { error } = await db.from(TABLE[seller]).update({ match_status: 'review', match_reason: e.message, match_checked_at: new Date().toISOString() }).eq('id', row.id).is('matched_event_id', null)
          if (error) problem(s, `${seller} ${row.id}: not recorded for review: ${error.message}`)
        } else problem(s, `${seller} ${row.id}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    // The next seller is placed against the pages as they now are, the ones still to come on a later run included.
    held = applyChanges(held, plan.changes.filter(c => (c.kind === 'create' || c.kind === 'attach') && !refused.has(c)), site.now)
  }
  result.durationMs = Date.now() - started; result.memoryMb = Math.round(process.memoryUsage().rss / 1048576)
  if (!on) result.lines = lines
  if (mode === 'live') {
    const { error } = await db.from('feed_import_state').update({ last_stats: { at: new Date().toISOString(), ...result } }).eq('id', 1)
    if (error) problem(null, `the run's own record was not written: ${error.message}`)
  }
  return result
}

/** Manual "create the event page" for one unmatched catalogue row (used by the Unmatched worklist). */
export async function createEventFromCatalogue(platform: Seller, id: string): Promise<{ ok: true; slug: string } | { ok: false; error: string }> {
  const db = createAdminClient() as Loose
  const { data: row, error: unread } = await db.from(TABLE[platform]).select('*').eq('id', id).maybeSingle() as { data: FullRow | null; error: { message: string } | null }
  if (unread) return { ok: false, error: unread.message }
  if (!row) return { ok: false, error: 'That listing no longer exists.' }
  if (row.matched_event_id) return { ok: false, error: 'That listing is already linked to a site event.' }
  if (row.gone_at) return { ok: false, error: 'That listing has been removed from the feed.' }
  const city = resolveFeedCity(row.city, platform === 'see_tickets' ? row.venue_address : null)
  if (!row.venue?.trim() || !city?.trim()) return { ok: false, error: 'The feed gives no venue or city for this show, so a page cannot be built. Hide it or link it by hand.' }
  if (!row.event_date || row.event_date < ukToday()) return { ok: false, error: 'That show is in the past.' }
  try {
    const site: SellerSite = await loadSellerSite(db), listing: SellerRow | undefined = site.catalogues[platform].find(r => r.id === String(row.id))
    const found = listing ? findHeldPage(site, platform, listing) : null
    if (found && 'on' in found) return { ok: false, error: `The site already lists this performance: ${say(found.on)}. Link it there instead.` }
    if (found) return { ok: false, error: `The site holds this performance as ${found.off.status}: ${say(found.off)} (${found.why}). A seller's listing does not bring it back.` }
    if (platform === 'gigsberg' && !await hasTickets(db, row.id)) return { ok: false, error: 'Gigsberg has no tickets for this show right now, so a page would have a dead button. Not created.' }
    const eventId = await createPage(db, platform, row, city, site.book.named(row.venue, city)?.id)
    const { data: ev } = await db.from('events').select('slug').eq('id', eventId).maybeSingle() as { data: { slug: string } | null }
    return { ok: true, slug: ev?.slug ?? '' }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
