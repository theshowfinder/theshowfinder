// Local events sweep: "what's on" listings from council, venue-group and tourist-board sites, for every city we have a
// source for. Sources live in the local_event_sources table (see /admin/local-events); each is either a paginated
// listing page (Derby's council sites) or an XML sitemap of event pages (the Visit-X tourist boards). Every event page
// is read for its schema.org Event markup — pages without it (articles, recurring listings) are remembered and skipped.
//
// These are non-ticketed local events (markets, festivals, workshops, community nights) that never appear on
// Ticketmaster. They are stored with category 'local' and events.source = '<city>_council'.
//
// Keeping it clean: a ledger (local_event_urls) remembers every page already read so a large sitemap is worked
// through once and afterwards only new and due pages are fetched.
//
// Status (Stage 3B, 31 Dec 2026). Only a page that SAYS cancelled or postponed changes a status. A page that has gone,
// is not in the list any more, moved out of our area or could not be read says nothing: the event keeps its last
// confirmed status and is reported. A listing here never undoes a cancellation it did not make itself (statusHold.ts),
// and never brings back a show its seller has cancelled. What could not be read or written is counted, never hidden.
//
// Copies: a listing is left out only when it is the same performance (building, start, title: performanceIdentity.ts) as
// one on the site or one read earlier in this run. What cannot be told apart is not added and is named for a person.
// Report-only: `dry` (or the stored mode, when it is not 'live') reads and compares as usual and writes nothing at all.
import { keepResolvedTimes } from './timeResolve.ts'
import { createHash } from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import type { EventStatus } from './types/database'
import { eventFromHtml, isHtmlParser } from './localEventHtml'
import {
  eventFromPage, eventsFromPage, lastStart, pickPerformance, storedKey, withSimpleviewDetails, eveningIfAmTypo, parseSitemap, matchesDetailPattern, chooseUrlsToFetch, isPastStart, parseRobots, robotsAllows, startOfUkDayIso,
  type RobotsRules,
  type ScrapedLocalEvent, type SitemapEntry, type LedgerRow,
} from './localEventParsing'
import { resolveEventCity } from './localEventCity'
import { canonicalVenueId, findSameVenueInCity } from './venueAlias'
import { ukDate } from './ukTime'
import { cleanThirdPartyLink } from './ownLinkAffiliate'
import { copyOf, findCopy, whenUk, type CopyAnswer, type HeldCopy } from './copyCheck'
import { isStatedOff, statusChange, type Speaker, type StatusChange } from './statusHold'
import { readOnlyDb } from './readOnlyDb'
import { ownRef, titleRelation, type Listing } from './performanceIdentity'
import { isTownOnlyVenue, venueFromTitle } from './townOnlyVenue'

type DbClient = ReturnType<typeof createAdminClient>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = { from: (t: string) => any }

const USER_AGENT = 'Mozilla/5.0 (compatible; TheShowFinderBot/1.0; +https://theshowfinder.com)'
const FETCH_TIMEOUT_MS = 15000
const DETAIL_CONCURRENCY = 6
const REQUEST_DELAY_MS = 120
const MAX_CHILD_SITEMAPS = 40
const DEFAULT_BUDGET_MS = 140_000
const MAX_VERIFY_PER_SOURCE = 60
const LIVE_STATUSES = ['upcoming', 'on_sale', 'sold_out', 'postponed']

export interface LocalEventSource {
  id: string
  key: string
  city: string
  label: string
  event_source: string
  base_url: string
  discovery: 'listing' | 'sitemap'
  discovery_url: string
  detail_pattern: string
  sitemap_child_pattern: string | null
  page_param: string | null
  page_size: number | null
  max_pages: number
  max_details_per_run: number
  /** How event pages are read: 'jsonld' (schema.org Event markup) or one of the HTML readers in localEventHtml.ts. */
  parser: string
  enabled: boolean
  last_run_at: string | null
  last_stats: SourceStats | null
}

export interface SourceStats {
  at: string
  mode: 'off' | 'dry' | 'live'
  action: 'refresh' | 'clean'
  discovered: number
  listComplete: boolean
  fetched: number
  events: number          // pages that were a usable, future event and were written
  duplicates: number      // already on the site as a ticketed show
  noEvent: number
  past: number
  gone: number            // event pages that returned 404/410. Not a cancellation: the event keeps its status
  cancelled: number       // events whose page says cancelled, set this run
  restored: number
  errors: number
  unseenLeft: number      // discovered pages not yet read (a large sitemap is worked through over several runs)
  errorStatuses?: Record<string, number>   // why pages could not be read: HTTP status, or 'timeout'
  robotsSkipped?: number  // pages robots.txt asks crawlers not to read
  crawlDelaySec?: number | null
  stoppedEarly: boolean
  detail?: string
  outcome?: 'ok' | 'partial' | 'failed'   // ok: list read in full, every page read, every write done
  writeErrors?: number
  incomplete?: string[]   // why it is not 'ok'
  ledgerErrors?: number   // the record of what was read could not be saved: those pages will be read again
  capHeld?: number        // cancellations over the per-run limit: next run
  notAttempted?: number   // pages due but not read this run
  unclear?: number        // rows re-checked without an answer
  unchanged?: number
  needsReview?: number    // could be a performance we already have: not added. For a person
  offNotAdded?: number    // new to us and already cancelled or postponed: nothing to list
  notes?: string[]        // the cases for a person, up to 40
  plan?: CouncilAction[]  // report-only runs: everything a live run would write
  heldOff?: number        // what the page says conflicts with a status we hold, which stands. For a person
  sellerCancelled?: number // not added: its seller has cancelled it
  moved?: number          // the site gave a show we hold a new page: same row, new link
  confirmed?: number      // already stored as off with no reason: the page says so too, which is now on record
  outOfArea?: number      // listed here before, now too far from every city we cover: left as it is, for a person
  goneTitles: string[]
  performances?: number   // performances read from pages that list several (one row each)
  aliases?: number        // pages reached under a second address and skipped
}

export interface CouncilAction { action: 'add' | 'update' | 'status' | 'confirm' | 'new venue'; title: string; start?: string; venue?: string; url?: string; detail: string }

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)) }

function slugify(str: string): string {
  return str.toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/[\s_]+/g, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '').substring(0, 80)
}

/** Fetch with the real HTTP status, so a 404/410 can be told apart from a timeout, a 403 or a 5xx. */
async function fetchWithStatus(url: string, accept = 'text/html'): Promise<{ status: number | null; body: string | null; finalUrl?: string }> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: accept }, signal: controller.signal, redirect: 'follow' })
    return { status: res.status, body: res.ok ? await res.text() : null, finalUrl: res.url || url }
  } catch {
    return { status: null, body: null }
  } finally {
    clearTimeout(timeout)
  }
}

// ── Registry ─────────────────────────────────────────────────────────────────

export async function loadSources(db: DbClient, filter: { city?: string; key?: string } = {}): Promise<LocalEventSource[]> {
  const loose = db as unknown as Loose
  const { data, error } = await loose.from('local_event_sources').select('*').eq('enabled', true)
  if (error) throw new Error(`could not read local_event_sources: ${error.message}`)
  let rows = (data ?? []) as LocalEventSource[]
  if (filter.city) rows = rows.filter(r => r.city.toLowerCase() === filter.city!.toLowerCase())
  if (filter.key) rows = rows.filter(r => r.key === filter.key)
  // Longest-waiting source first, so a short time budget still rotates through every source.
  return rows.sort((a, b) => (a.last_run_at ?? '').localeCompare(b.last_run_at ?? ''))
}

// ── Reading one event page ───────────────────────────────────────────────────

function readEventPage(parser: string | null | undefined, html: string, pageUrl: string, fallbackCity: string) {
  const ev = isHtmlParser(parser) ? eventFromHtml(parser, html, pageUrl, fallbackCity) : eventFromPage(html, pageUrl, fallbackCity)
  // Tourism sites on the Simpleview platform keep the start time, venue and booking link in a data block the page
  // draws with a script: read it so the listing gets its real time and venue (see withSimpleviewDetails).
  return ev ? eveningIfAmTypo(withSimpleviewDetails(ev, html)) : null
}

/** Every performance on the page (schema.org pages list one Event per performance); HTML readers give one event. */
function readEventPages(parser: string | null | undefined, html: string, pageUrl: string, fallbackCity: string) {
  if (isHtmlParser(parser)) { const one = readEventPage(parser, html, pageUrl, fallbackCity); return one ? [one] : [] }
  return eventsFromPage(html, pageUrl, fallbackCity).map(ev => eveningIfAmTypo(withSimpleviewDetails(ev, html)))
}

// ── robots.txt: what a site asks crawlers not to read, and how fast to go ─────

const MAX_CRAWL_DELAY_SEC = 10
/** 4xx means the site has no rules (RFC 9309). No answer or a server error means we don't know them, so nothing is read. */
async function loadRobots(baseUrl: string): Promise<RobotsRules & { unread?: boolean }> {
  const res = await fetchWithStatus(absolute(baseUrl, '/robots.txt'), 'text/plain,*/*')
  if (res.body) return parseRobots(res.body)
  return { allow: [], disallow: [], crawlDelaySec: null, ...(res.status && res.status < 500 ? {} : { unread: true }) }
}
function pathOf(url: string): string {
  try { const u = new URL(url); return u.pathname + u.search } catch { return url }
}

// ── Discovery: which event pages does this source list? ──────────────────────

function absolute(base: string, path: string): string {
  try { return new URL(path, base).toString() } catch { return path }
}

function extractListingLinks(html: string, source: LocalEventSource): string[] {
  const found = new Set<string>()
  const re = /href="([^"#]+)"/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    const url = absolute(source.base_url, m[1].replace(/&amp;/g, '&')).split('?')[0]
    if (matchesDetailPattern(url, source.detail_pattern) && url.startsWith(source.base_url)) found.add(url)
  }
  return [...found]
}

async function discoverListing(source: LocalEventSource): Promise<{ entries: SitemapEntry[]; complete: boolean }> {
  const listingUrl = absolute(source.base_url, source.discovery_url)
  const first = await fetchWithStatus(listingUrl)
  if (!first.body) return { entries: [], complete: false }
  const urls = new Set(extractListingLinks(first.body, source))

  const totalMatch = first.body.match(/Showing\s+\d+\s+to\s+\d+\s+of\s+(\d+)\s+results/i)
  const total = totalMatch ? parseInt(totalMatch[1], 10) : null
  const pageSize = source.page_size ?? 12
  const wantedPages = total ? Math.ceil(total / pageSize) : source.max_pages
  const pageCount = Math.min(wantedPages, source.max_pages)

  // Only "complete" when the listing said how many results there were and every page of them was read.
  let complete = Boolean(total) && wantedPages <= source.max_pages
  if (source.page_param) {
    for (let page = 2; page <= pageCount; page++) {
      await sleep(REQUEST_DELAY_MS)
      const res = await fetchWithStatus(`${listingUrl}${listingUrl.includes('?') ? '&' : '?'}${source.page_param}=${page}`)
      if (!res.body) { complete = false; continue }
      for (const u of extractListingLinks(res.body, source)) urls.add(u)
    }
  }
  return { entries: [...urls].map(url => ({ url, lastmod: null })), complete: complete && urls.size > 0 }
}

async function discoverSitemap(source: LocalEventSource): Promise<{ entries: SitemapEntry[]; complete: boolean }> {
  const root = await fetchWithStatus(absolute(source.base_url, source.discovery_url), 'application/xml,text/xml,*/*')
  if (!root.body) return { entries: [], complete: false }
  const parsed = parseSitemap(root.body)
  let complete = true
  let all: SitemapEntry[] = []

  if (parsed.isIndex) {
    const childRe = source.sitemap_child_pattern ? new RegExp(source.sitemap_child_pattern, 'i') : null
    const children = parsed.entries.filter(e => !childRe || childRe.test(e.url))
    if (children.length > MAX_CHILD_SITEMAPS) complete = false
    for (const child of children.slice(0, MAX_CHILD_SITEMAPS)) {
      await sleep(REQUEST_DELAY_MS)
      const res = await fetchWithStatus(child.url, 'application/xml,text/xml,*/*')
      if (!res.body) { complete = false; continue }
      all = all.concat(parseSitemap(res.body).entries)
    }
  } else {
    all = parsed.entries
  }

  const seen = new Set<string>()
  const entries = all.filter(e => {
    if (seen.has(e.url) || !matchesDetailPattern(e.url, source.detail_pattern)) return false
    seen.add(e.url)
    return true
  })
  return { entries, complete: complete && entries.length > 0 }
}

// ── Venues and events ────────────────────────────────────────────────────────

const venueCache = new Map<string, string>()

const NEW_VENUE = 'new'
/** The venue's id; in a report-only run NEW_VENUE when a live run would have to create it. */
async function findOrCreateVenue(db: DbClient, ev: ScrapedLocalEvent, city: string, stats: SourceStats): Promise<string | null> {
  // A listing that gives only the town as its venue (23 Dec 2026, Geoff: The Old Vol and The Anchor were shown at a
  // city-centre restaurant's address): take the venue from the title when it names one, and never give a town-only
  // venue an address, postcode or position (src/lib/townOnlyVenue.ts).
  let venueName = ev.venueName
  let address = ev.address, postcode = ev.postcode, lat = ev.lat, lng = ev.lng
  if (isTownOnlyVenue(ev.venueName, city, ev.city ? [ev.city] : [])) {
    address = null; postcode = null; lat = null; lng = null
    const named = venueFromTitle(ev.title)
    if (named) {
      const known = await findSameVenueInCity(db, named, city, null)
      if (known) return known
      if (/^the\s/i.test(named)) venueName = named
    }
  }
  const slug = slugify(`${venueName}-${city}`)
  const cached = venueCache.get(slug)
  if (cached) return cached
  const { data: existing } = await db.from('venues').select('id').eq('slug', slug).maybeSingle()
  if (existing) {
    const id = (await canonicalVenueId(db, existing.id)) ?? existing.id
    venueCache.set(slug, id)
    return id
  }
  // Council feeds name venues their own way ("Chalk" for Ticketmaster's "Chalk, Brighton", "The Bodega" for "The
  // Bodega, Nottingham"): reuse that record instead of creating a second venue page for the same place.
  const same = await findSameVenueInCity(db, venueName, city, postcode)
  if (same) { venueCache.set(slug, same); return same }

  if (stats.mode !== 'live') { stats.plan?.push({ action: 'new venue', title: venueName, detail: `${city}${postcode ? `, ${postcode}` : ''}` }); return NEW_VENUE }
  const { data, error } = await db
    .from('venues')
    .insert({ name: venueName, slug, address: address ?? 'See venue website', city, postcode: postcode ?? '', country: 'GB', lat, lng })
    .select('id')
    .single()

  if (error) {
    if (error.code === '23505') {
      const { data: retry } = await db.from('venues').select('id').eq('slug', slug).maybeSingle()
      const id = await canonicalVenueId(db, retry?.id)
      if (id) venueCache.set(slug, id)
      return id
    }
    console.error(`[local-events] venue insert failed for "${venueName}": ${error.message}`)
    return null
  }
  if (data?.id) venueCache.set(slug, data.id)
  return data?.id ?? null
}

/** One listing, as the shared rules compare it. The page address is not a performance id (ownRef says so). */
const asListing = (ev: ScrapedLocalEvent, source: LocalEventSource, city: string): Listing => ({
  title: ev.title, start: ev.startDate, venue: { name: ev.venueName, city, postcode: ev.postcode, lat: ev.lat, lng: ev.lng },
  ref: ownRef({ id: '', source: source.event_source, source_url: ev.sourceUrl, ticketmaster_id: null }),
})

/** Whether the site already has this performance, from any source and whatever its status: see copyCheck.ts. */
async function heldCopy(db: DbClient, ev: ScrapedLocalEvent, source: LocalEventSource, city: string, siblings: Listing[]): Promise<CopyAnswer> {
  const dayStart = startOfUkDayIso(Date.parse(ev.startDate))
  const dayEnd = new Date(Date.parse(dayStart) + 26 * 3_600_000).toISOString()   // covers a 25-hour clock-change day
  type Row = Parameters<typeof copyOf>[0] & { venue: HeldCopy['venue'] | null; artists: Array<{ artist: { name: string | null } | null }> | null }
  const rows: Row[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await (db as unknown as Loose)
      .from('events')
      .select('id, title, slug, start_date, doors_time, category, source, source_url, ticketmaster_id, status, venue:venues!inner(id, name, city, postcode, lat, lng), artists:event_artists(artist:artists(id, name))')
      .ilike('venue.city', city).is('merged_into', null).gte('start_date', dayStart).lt('start_date', dayEnd).order('id').range(from, from + 999)
    if (error) throw new Error(`could not check for a copy: ${error.message}`)   // unknown is not "new"
    rows.push(...((data ?? []) as Row[]))
    if ((data ?? []).length < 1000) break
  }
  const held = rows.filter(r => r.venue && r.source_url !== ev.sourceUrl && ukDate(r.start_date) === ukDate(ev.startDate))
    .map(r => copyOf({ ...r, venue: r.venue!, acts: (r.artists ?? []).flatMap(a => a.artist?.name ? [a.artist.name] : []) }))
  return findCopy(asListing(ev, source, city), held, siblings)
}

/** The limit on taking events off, on every path. Counted before the write, so pages read side by side cannot overshoot. */
function mayTakeOff(stats: SourceStats, settings: Settings): boolean {
  if (stats.cancelled >= settings.cap) { stats.capHeld = (stats.capHeld ?? 0) + 1; return false }
  stats.cancelled++
  return true
}
const note = (stats: SourceStats, text: string) => { const l = (stats.notes ??= []); if (l.length < (stats.mode === 'live' ? 40 : 2000)) l.push(text.slice(0, 400)) }
const speaker = (source: LocalEventSource, row: HeldRow): Speaker => ({ source: 'council', by: `council/${source.event_source}|${source.key}`, via: 'feed', sold: SELLER_LINKS.some(k => row[k]) })

/** A change to cancelled or postponed. Recording who confirmed one that is already stored takes nothing off. */
const takesOff = (row: HeldRow, w: { status: string }) => isStatedOff(w.status) && w.status !== row.status
/** What the page's status means for the row: a write within the limit, or nothing. Conflicts are noted. */
function decideRowStatus(row: HeldRow, says: string, source: LocalEventSource, stats: SourceStats, settings: Settings, now: string): StatusChange['write'] {
  const c = statusChange(row, says, speaker(source, row), now)
  if (c.held) { stats.heldOff = (stats.heldOff ?? 0) + 1; note(stats, `status conflict: ${row.title} ${whenUk(row.start_date)} (${row.id}): ${c.why}`); return null }
  if (c.write && takesOff(row, c.write)) return mayTakeOff(stats, settings) ? c.write : null
  if (c.write && isStatedOff(c.write.status)) stats.confirmed = (stats.confirmed ?? 0) + 1
  return c.write
}

const SELLER_LINKS = ['tickets_url', 'see_tickets_affiliate_url', 'gigsberg_affiliate_url', 'stubhub_url', 'ttd_url'] as const
const MAX_MOVE_CHECKS = 20   // old pages asked about in one run
/**
 * A page lists a performance that is on here, from another page of the same site. Exeter, Brighton and Aberdeen give shows
 * new pages every week. It moved only if the old page is gone, or leads to the new one, when asked NOW: an old note that it
 * was gone proves nothing (pages come back), and neither does a page that does not answer. A page still in the site's list
 * is read on its own turn. The look keeps to robots.txt, the crawl delay, the run's time and a limit of its own.
 */
async function pageMoved(row: HeldRow, to: string, ask: { listed: Set<string>; robots: RobotsRules; pause: number; deadline: number; left: number }): Promise<'yes' | 'no' | 'unread' | 'barred' | 'later'> {
  const page = row.source_url.split('#')[0], path = (u: string) => u.split(/[#?]/)[0].replace(/\/+$/, '')
  if (ask.listed.has(page)) return 'no'
  if (!robotsAllows(ask.robots, pathOf(page))) return 'barred'
  if (ask.left <= 0 || Date.now() + ask.pause > ask.deadline) return 'later'
  ask.left--
  await sleep(ask.pause)
  const res = await fetchWithStatus(page)
  if (res.status === 404 || res.status === 410) return 'yes'
  if (!res.body) return 'unread'
  return res.finalUrl && path(res.finalUrl) !== path(page) && path(res.finalUrl) === path(to) ? 'yes' : 'no'
}
const ROW_COLUMNS = `id, title, status, source_url, start_date, doors_time, details, description, category, venue_id, image_url, own_ticket_url, ${SELLER_LINKS.join(', ')}`
type HeldRow = { id: string; title: string; status: string; source_url: string; start_date: string; doors_time: string | null; details: Record<string, unknown> | null; description: string | null; category: string; venue_id: string | null; image_url: string | null; own_ticket_url: string | null } & Record<(typeof SELLER_LINKS)[number], string | null>

/**
 * The start to keep for a row we hold: one set by hand or found on a seller's page stays while the day agrees. A show still
 * to come is never moved to a day that has passed: that takes it off the site, and a listings page is no authority for it
 * (Taskmaster Live, Manchester: 26 May 2027 would have become 28 December 2026).
 */
function keptTimes(row: HeldRow, startDate: string, stats: SourceStats): { start_date: string } {
  const ukDay = (iso: string) => new Date(Date.parse(iso)).toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
  const today = ukDay(new Date().toISOString())
  if (ukDay(row.start_date) >= today && ukDay(startDate) < today) {
    stats.needsReview = (stats.needsReview ?? 0) + 1
    note(stats, `start not moved: ${row.title} (${row.id}) is on ${whenUk(row.start_date)} here; the page now gives ${whenUk(startDate)}, which has passed: ${row.source_url}`)
    return { start_date: row.start_date }
  }
  const sameDay = ukDay(row.start_date) === ukDay(startDate)
  const noTime = /T00:00/.test(new Date(Date.parse(startDate)).toLocaleString('sv-SE', { timeZone: 'Europe/London' }).replace(' ', 'T'))
  if (sameDay && (noTime || row.details?.time_source)) return { start_date: row.start_date }
  return { start_date: keepResolvedTimes({ start_date: row.start_date, doors_time: row.doors_time }, { start_date: startDate, doors_time: null }).start_date }
}

async function writeLocalEvent(db: DbClient, ev: ScrapedLocalEvent, source: LocalEventSource, city: string, row: HeldRow | undefined, stats: SourceStats, settings: Settings): Promise<'written' | 'skipped' | 'error'> {
  const loose = db as unknown as Loose, now = new Date().toISOString(), dry = settings.mode !== 'live'
  // Never held, and off: there is nothing to list.
  if (!row && isStatedOff(ev.status)) { stats.offNotAdded = (stats.offNotAdded ?? 0) + 1; return 'skipped' }
  const fail = (why: string): 'error' => {
    stats.writeErrors = (stats.writeErrors ?? 0) + 1
    note(stats, `not written: ${ev.title} ${whenUk(ev.startDate)}: ${why}`)
    console.error(`[local-events] event write failed for "${ev.title}" (${ev.sourceUrl}): ${why}`)
    return 'error'
  }
  const venueId = await findOrCreateVenue(db, ev, city, stats)
  if (!venueId) return fail('no venue')
  const fields = {
    title: ev.title,
    description: ev.description,
    category: ev.category ?? 'local',   // the page's own event type when it states one (localEventParsing.categoryFromSchema)
    venue_id: venueId,
    ...(ev.endDate !== undefined ? { end_date: ev.endDate } : {}),
    image_url: ev.imageUrl,
    own_ticket_url: cleanThirdPartyLink(ev.ticketUrl),
    last_synced_at: now,
    ...(row && row.source_url !== ev.sourceUrl ? { source_url: ev.sourceUrl } : {}),   // its page moved (pageMoved)
  }
  const at = { title: ev.title, start: ev.startDate, venue: `${ev.venueName}, ${city}`, url: ev.sourceUrl }
  if (row) {
    const status = decideRowStatus(row, ev.status, source, stats, settings, now), times = keptTimes(row, ev.startDate, stats)
    const changed = (['title', 'description', 'category', 'venue_id', 'image_url', 'own_ticket_url'] as const).filter(k => (row[k] ?? null) !== (fields[k] ?? null)) as string[]
    if (fields.source_url) changed.push(`source_url ${row.source_url} to ${fields.source_url}`)
    if (Date.parse(row.start_date) !== Date.parse(times.start_date)) changed.push(`start_date ${whenUk(row.start_date)} to ${whenUk(times.start_date)}`)
    if (!changed.length && !status) stats.unchanged = (stats.unchanged ?? 0) + 1
    if (dry) {
      if (changed.length) stats.plan?.push({ action: 'update', ...at, detail: `${row.id}: ${changed.join(', ')}` })
      if (status) stats.plan?.push({ action: status.status === row.status ? 'confirm' : 'status', ...at, detail: `${row.id}: ${row.status} to ${status.status}` })
      return 'written'
    }
    // The status is written only when it changes: a listing's "on" does not take back a seller's "sold out".
    const { error } = await loose.from('events').update({ ...fields, ...times, ...(status ?? {}) }).eq('id', row.id)
    if (error && status && takesOff(row, status)) stats.cancelled--
    return error ? fail(error.message) : 'written'
  }
  if (dry) { stats.plan?.push({ action: 'add', ...at, detail: source.event_source }); return 'written' }
  const idSuffix = createHash('md5').update(ev.sourceUrl).digest('hex').slice(0, 8)
  const { error } = await loose.from('events').insert({
    ...fields, slug: `${slugify(ev.title)}-${idSuffix}`, start_date: ev.startDate, currency: 'GBP', status: ev.status as EventStatus, is_featured: false,
    source: source.event_source, source_url: ev.sourceUrl,
  })
  return error ? fail(error.message) : 'written'
}

// ── Ledger ───────────────────────────────────────────────────────────────────

async function loadLedger(loose: Loose, sourceKey: string): Promise<Map<string, LedgerRow>> {
  const map = new Map<string, LedgerRow>()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await loose.from('local_event_urls').select('url, state, checked_at, start_date').eq('source_key', sourceKey).range(from, from + 999)
    if (error) throw new Error(`could not read the page ledger: ${error.message}`)
    if (!data || data.length === 0) break
    for (const r of data as Array<LedgerRow & { url: string }>) map.set(r.url, { state: r.state, checked_at: r.checked_at, start_date: r.start_date })
    if (data.length < 1000) break
  }
  return map
}

async function writeLedger(loose: Loose, sourceKey: string, rows: Array<{ url: string; state: LedgerRow['state']; start_date?: string | null }>, stats: SourceStats): Promise<void> {
  if (rows.length === 0 || stats.mode !== 'live') return
  const checked_at = new Date().toISOString()
  const { error } = await loose.from('local_event_urls').upsert(rows.map(r => ({ url: r.url, source_key: sourceKey, state: r.state, start_date: r.start_date ?? null, checked_at })), { onConflict: 'url' })
  if (error) { stats.ledgerErrors = (stats.ledgerErrors ?? 0) + 1; console.error(`[local-events] ledger write failed for ${sourceKey}: ${error.message}`) }
}

/** The rows this site gave us, by address. Throws when they cannot all be read: a row we failed to see is not new. */
async function loadHeld(loose: Loose, source: LocalEventSource): Promise<Map<string, HeldRow>> {
  const out = new Map<string, HeldRow>()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await loose.from('events').select(ROW_COLUMNS).eq('source', source.event_source).like('source_url', `${source.base_url}%`).order('id').range(from, from + 999)
    if (error) throw new Error(`could not read the events we hold: ${error.message}`)
    for (const r of (data ?? []) as HeldRow[]) out.set(r.source_url, r)
    if ((data ?? []).length < 1000) return out
  }
}

// ── Settings shared by every source ──────────────────────────────────────────

interface Settings { mode: 'off' | 'dry' | 'live'; cap: number }

async function loadSettings(loose: Loose): Promise<Settings> {
  const { data, error } = await loose.from('council_sync_state').select('mode, max_removals_per_run').eq('id', 1).maybeSingle()
  if (error) throw new Error(`could not read the import settings: ${error.message}`)
  const st = data as { mode?: 'off' | 'dry' | 'live'; max_removals_per_run?: number } | null
  return { mode: st?.mode ?? 'dry', cap: Math.max(0, st?.max_removals_per_run ?? 20) }
}

function emptyStats(mode: Settings['mode'], action: SourceStats['action']): SourceStats {
  return {
    at: new Date().toISOString(), mode, action, discovered: 0, listComplete: false, fetched: 0, events: 0, duplicates: 0, noEvent: 0,
    past: 0, gone: 0, cancelled: 0, restored: 0, errors: 0, unseenLeft: 0, stoppedEarly: false, goneTitles: [], ...(mode === 'live' ? {} : { plan: [] }),
  }
}

/** A page of an event we list has gone. Counted and named for a person; the event itself is not touched. */
function noteGone(title: string, stats: SourceStats): void {
  stats.gone++
  if (stats.goneTitles.length < 15) stats.goneTitles.push(title.slice(0, 80))
}

/** ok only when everything due was read and everything decided was written. `incomplete` says what was not. */
function settle(stats: SourceStats): void {
  const why: Array<[number | boolean | undefined, string]> = [
    [stats.action === 'refresh' && !stats.listComplete, 'the site\'s list was not read in full, or does not say how long it is'],
    [stats.errors, `${stats.errors} pages could not be read`],
    [stats.unclear, `${stats.unclear} rows re-checked without an answer`],
    [stats.writeErrors, `${stats.writeErrors} events not written`],
    [stats.ledgerErrors, `${stats.ledgerErrors} records of what was read not saved`],
    [stats.capHeld, `${stats.capHeld} cancellations over the limit, left for the next run`],
    [stats.notAttempted, `${stats.notAttempted} pages due, left for the next run`],
    [stats.stoppedEarly, 'stopped at the time limit'],
  ]
  stats.incomplete = why.filter(([on]) => on).map(([, text]) => text)
  stats.outcome = stats.discovered === 0 && stats.errors > 0 ? 'failed' : stats.incomplete.length ? 'partial' : 'ok'
}
/** Something went wrong, as opposed to work simply left for the next turn. */
export const hadFailures = (s: SourceStats): boolean => s.outcome === 'failed' || !!(s.errors || s.unclear || s.writeErrors || s.ledgerErrors || s.capHeld)

// ── Refresh one source ───────────────────────────────────────────────────────

async function refreshSource(db: DbClient, source: LocalEventSource, settings: Settings, deadline: number, seen: HeldCopy[], maxPages = Infinity): Promise<SourceStats> {
  const loose = db as unknown as Loose
  const stats = emptyStats(settings.mode, 'refresh')

  const found = source.discovery === 'sitemap' ? await discoverSitemap(source) : await discoverListing(source)
  stats.discovered = found.entries.length
  stats.listComplete = found.complete
  if (found.entries.length === 0) {
    stats.errors++
    stats.detail = 'could not read the site\'s event list this run; nothing changed'
    return stats
  }

  const ledger = await loadLedger(loose, source.key)
  const held = await loadHeld(loose, source)
  const rowsOf = new Map<string, HeldRow[]>()   // by page: one page can hold several performances
  for (const r of held.values()) { const k = r.source_url.split('#')[0]; const l = rowsOf.get(k); if (l) l.push(r); else rowsOf.set(k, [r]) }
  // Respect robots.txt: skip pages the site asks crawlers not to read, and keep to its Crawl-delay
  // (one page at a time with that pause) so the sweep never hammers a small site.
  const robots = await loadRobots(source.base_url)
  if (robots.unread) { stats.errors++; stats.detail = 'robots.txt could not be read, so no page was'; return stats }
  const allowedEntries = found.entries.filter(e => robotsAllows(robots, pathOf(e.url)))
  stats.robotsSkipped = found.entries.length - allowedEntries.length
  const crawlDelaySec = robots.crawlDelaySec ? Math.min(robots.crawlDelaySec, MAX_CRAWL_DELAY_SEC) : null
  stats.crawlDelaySec = crawlDelaySec
  const concurrency = crawlDelaySec ? 1 : DETAIL_CONCURRENCY
  const pause = crawlDelaySec ? crawlDelaySec * 1000 : REQUEST_DELAY_MS
  const toFetch = chooseUrlsToFetch(allowedEntries, ledger, Date.now(), Math.min(source.max_details_per_run, maxPages))
  const due = chooseUrlsToFetch(allowedEntries, ledger, Date.now(), Number.MAX_SAFE_INTEGER).length

  const now = Date.now()
  const written = new Set<string>()
  const queued = new Map<string, number>()   // by address: rows written this run, so two pages never write one row
  const refreshed = new Set<string>()   // event rows written this run (not re-checked again below)
  const discovered = new Set(found.entries.map(e => e.url))
  let knownChecked = 0, knownGone = 0, movesLeft = 0
  const ask = { listed: discovered, robots, pause, deadline, left: Math.min(MAX_MOVE_CHECKS, maxPages) }
  for (let i = 0; i < toFetch.length; i += concurrency) {
    if (Date.now() > deadline) { stats.stoppedEarly = true; break }
    const batch = toFetch.slice(i, i + concurrency)
    const pages = await Promise.all(batch.map(async url => ({ url, ...(await fetchWithStatus(url)) })))
    const ledgerRows: Array<{ url: string; state: LedgerRow['state']; start_date?: string | null }> = []

    await Promise.all(pages.map(async page => {
      stats.fetched++
      const wasEvent = ledger.get(page.url)?.state === 'event'
      if (wasEvent) knownChecked++
      if (page.status === 404 || page.status === 410) {
        ledgerRows.push({ url: page.url, state: 'gone' })
        const rows = (rowsOf.get(page.url.split('#')[0]) ?? []).filter(r => LIVE_STATUSES.includes(r.status) && Date.parse(r.start_date) > now)
        if (!rows.length) { stats.gone++; return }
        knownGone++
        for (const r of rows) noteGone(r.title, stats)
        // Most known pages vanishing together means the site changed shape. Nothing is removed either way; this says why.
        if (knownChecked >= 10 && knownGone / knownChecked > 0.6) stats.detail = 'most known events returned 404 at once; assuming the site changed, nothing removed'
        return
      }
      if (!page.body) {   // timeout / 403 / 5xx: say nothing, look again next time
        stats.errors++
        const k = String(page.status ?? 'timeout')
        stats.errorStatuses = { ...(stats.errorStatuses ?? {}), [k]: (stats.errorStatuses?.[k] ?? 0) + 1 }
        return
      }

      // The same page reached under a second address (Derby LIVE /derby-live/whats-on/x/?i=… redirects to /whats-on/x/):
      // read once, under the address the site itself uses, so one show can never become two records.
      if (page.finalUrl && page.finalUrl !== page.url && (held.has(page.finalUrl) || discovered.has(page.finalUrl))) {
        stats.duplicates++
        stats.aliases = (stats.aliases ?? 0) + 1
        ledgerRows.push({ url: page.url, state: 'noevent' })
        return
      }
      const all = readEventPages(source.parser, page.body, page.url, source.city)
      if (all.length === 0) { stats.noEvent++; ledgerRows.push({ url: page.url, state: 'noevent' }); return }
      const own = held.get(page.url)
      if (own && all.length === 1 && anotherPage(own, page.url, page.finalUrl, all[0], stats)) { ledgerRows.push({ url: page.url, state: 'event', start_date: own.start_date }); return }
      const last = lastStart(all) as string
      // Still on: not started yet, or a run whose last day has not passed (kept with its real start and end dates).
      const upcoming = all.filter(ev => !isPastStart(ev.startDate, now) || (!!ev.endDate && ev.endDate >= startOfUkDayIso(now)))
      if (upcoming.length === 0) { stats.past++; ledgerRows.push({ url: page.url, state: 'past', start_date: last }); return }
      if (all.length > 1) stats.performances = (stats.performances ?? 0) + upcoming.length

      const city = resolveEventCity(upcoming[0].city, source.city, { lat: upcoming[0].lat, lng: upcoming[0].lng })
      if (!city) {   // too far from every city we cover: not added. One we listed before is reported, not cancelled
        stats.noEvent++
        if (rowsOf.has(page.url.split('#')[0])) stats.outOfArea = (stats.outOfArea ?? 0) + 1
        ledgerRows.push({ url: page.url, state: 'noevent', start_date: last })
        return
      }
      let failed = false
      const sameDay = (ev: ScrapedLocalEvent) => upcoming.filter(o => o !== ev && ukDate(o.startDate) === ukDate(ev.startDate)).map(o => asListing(o, source, city))
      for (const ev of upcoming) {
        const pageRows = [...(rowsOf.get(page.url.split('#')[0]) ?? []), ...(ev.performanceKey && held.has(ev.performanceKey) ? [held.get(ev.performanceKey)!] : [])]
        ev.sourceUrl = storedKey(ev, page.url, pageRows)
        const row = held.get(ev.sourceUrl), me = asListing(ev, source, city)
        if (queued.has(ev.sourceUrl)) { stats.duplicates++; continue }
        queued.set(ev.sourceUrl, 1)
        // One performance on two pages, or on two sites of one source, is added once a run. Compared and noted before
        // anything is awaited: pages are read side by side.
        const inRun = row ? { kind: 'new' as const } : findCopy(me, seen.filter(x => ukDate(x.start) === ukDate(ev.startDate)), sameDay(ev))
        seen.push({ ...me, id: ev.sourceUrl, status: isStatedOff(ev.status) ? ev.status : 'upcoming', label: `${ev.title} | ${ev.venueName} | ${whenUk(ev.startDate)} | ${ev.sourceUrl}` })
        try {
          let into = row
          const copy: CopyAnswer = row ? { kind: 'new' } : inRun.kind !== 'new' ? inRun : await heldCopy(db, ev, source, city, sameDay(ev))
          const what = `${ev.title} | ${ev.venueName} | ${whenUk(ev.startDate)} | ${ev.sourceUrl}`
          if (copy.kind === 'listed') {
            const old = [...held.values()].find(r => r.id === copy.copy.id), moved = old ? await pageMoved(old, ev.sourceUrl, ask) : 'no'
            if (moved === 'later') { failed = true; movesLeft++; continue }
            if (moved === 'unread') { failed = true; refreshed.add(old!.source_url); stats.unclear = (stats.unclear ?? 0) + 1; note(stats, `not decided, the old page could not be read: ${what} (${old!.source_url})`); continue }
            if (moved === 'barred') note(stats, `not decided, robots.txt asks us not to read the old page: ${what} (${old!.source_url})`)
            if (moved !== 'yes') { stats.duplicates++; continue }
            into = old; refreshed.add(old!.source_url); stats.moved = (stats.moved ?? 0) + 1
            note(stats, `new page for a show we hold: ${what} (${old!.id}, was ${old!.source_url})`)
          }
          if (copy.kind === 'off') {
            // Our own row, off with no reason on record: this site's page may have gone, or the show may really be off. The
            // stored row does not say which, and a listings page is no proof that it is back. A person decides.
            const own = [...held.values()].find(r => r.id === copy.copy.id)
            if (own && !own.details?.status_said) { stats.needsReview = (stats.needsReview ?? 0) + 1; note(stats, `not added, stored as ${own.status} with no reason on record, and the site now lists it on another page: ${what} (${own.id}, ${own.source_url})`); continue }
            stats.sellerCancelled = (stats.sellerCancelled ?? 0) + 1; note(stats, `not added, ${copy.why}: ${what} (${copy.copy.label})`); continue
          }
          if (copy.kind === 'review') { stats.needsReview = (stats.needsReview ?? 0) + 1; note(stats, `not added, ${copy.why}: ${what} (${copy.copies.slice(0, 3).map(c => c.label).join(' / ')})`); continue }
          const did = await writeLocalEvent(db, ev, source, city, into, stats, settings)
          if (did === 'written') { stats.events++; refreshed.add(ev.sourceUrl) } else if (did === 'error') failed = true
        } catch (e) {
          failed = true; stats.writeErrors = (stats.writeErrors ?? 0) + 1
          note(stats, `not written: ${ev.title} ${whenUk(ev.startDate)}: ${e instanceof Error ? e.message : e}`)
          console.error(`[local-events] ${source.key} "${ev.title}": ${e instanceof Error ? e.message : e}`)
        }
      }
      // A page with something left unwritten is not recorded as read, so the next run tries it again.
      if (failed) return
      // The ledger keeps the LAST performance, so the page is re-checked until the run is over (chooseUrlsToFetch).
      ledgerRows.push({ url: page.url, state: 'event', start_date: last })
    }))

    await writeLedger(loose, source.key, ledgerRows, stats)
    for (const r of ledgerRows) written.add(r.url)
    await sleep(pause)
  }

  stats.notAttempted = Math.max(0, due - stats.fetched) + movesLeft
  stats.unseenLeft = found.entries.filter(e => !ledger.has(e.url) && !written.has(e.url)).length

  // Events the site no longer lists at all (only trusted when the whole list was read this run).
  if (found.complete && Date.now() < deadline) {
    const listed = new Set(found.entries.map(e => e.url))
    const { data: rows, error: rowsError } = await loose.from('events')
      .select(ROW_COLUMNS)
      .eq('source', source.event_source)
      .like('source_url', `${source.base_url}%`)
      .gte('start_date', new Date().toISOString())
      .in('status', LIVE_STATUSES)
      .order('last_synced_at', { ascending: true, nullsFirst: true })
      .limit(500)
    if (rowsError) throw new Error(`could not read the events to re-check: ${rowsError.message}`)
    // A page found gone in the last week is not asked again: those rows stay listed now, and would fill every run.
    const goneLately = (url: string) => { const l = ledger.get(url.split('#')[0]); return l?.state === 'gone' && Date.parse(l.checked_at) > now - 7 * 86_400_000 }
    const dropped = ((rows ?? []) as HeldRow[]).filter(r => !listed.has(r.source_url) && !listed.has(r.source_url.split('#')[0]) && !refreshed.has(r.source_url) && !goneLately(r.source_url))
    const check = dropped.slice(0, Math.min(MAX_VERIFY_PER_SOURCE, maxPages))
    const result = await verifyEvents(source, loose, check, stats, settings, deadline, pause)
    stats.unclear = (stats.unclear ?? 0) + result.unclear
    stats.notAttempted += dropped.length - result.checked
  }
  return stats
}

/**
 * The site sent us from this row's page to another one, about another day or another show (Taskmaster's led to a football
 * league). Visit Leeds does this: once Jack
 * Whitehall on 6 February had its own page, the old address led to 25 February, and the row was moved there. That page is
 * about another performance (often one we hold), so it says nothing about this one: not its date, not its status.
 */
function anotherPage(row: Pick<HeldRow, 'id' | 'title' | 'start_date' | 'source_url'>, asked: string, finalUrl: string | undefined, ev: { title: string; startDate: string }, stats: SourceStats): boolean {
  const path = (u: string) => { try { return decodeURIComponent(new URL(u).pathname).replace(/\/+$/, '').toLowerCase() } catch { return u } }
  const day = (iso: string) => new Date(Date.parse(iso)).toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
  if (!finalUrl || path(finalUrl) === path(asked) || (day(ev.startDate) === day(row.start_date) && titleRelation(ev.title, row.title) !== 'unrelated')) return false
  stats.needsReview = (stats.needsReview ?? 0) + 1
  note(stats, `not changed: ${row.title} (${row.id}, ${whenUk(row.start_date)}): its page now leads to another one, ${ev.title} on ${whenUk(ev.startDate)}: ${finalUrl}`)
  return true
}

/** Check events directly on their own page: a "cancelled" marker takes them off; a gone page is only reported; a live page is stamped as refreshed. */
async function verifyEvents(
  source: LocalEventSource,
  loose: Loose,
  rows: HeldRow[],
  stats: SourceStats,
  settings: Settings,
  deadline: number,
  pauseMs = REQUEST_DELAY_MS,
): Promise<{ checked: number; stillLive: number; unclear: number; cancelledByPage: number }> {
  const out = { checked: 0, stillLive: 0, unclear: 0, cancelledByPage: 0, gone: 0 }
  if (settings.mode === 'off') return out
  for (const row of rows) {
    if (Date.now() > deadline) { stats.stoppedEarly = true; break }
    const res = await fetchWithStatus(row.source_url)
    out.checked++
    await sleep(pauseMs)
    if (res.status === 404 || res.status === 410) {
      out.gone++
      noteGone(row.title, stats)
      await writeLedger(loose, source.key, [{ url: row.source_url.split('#')[0], state: 'gone' }], stats)
      if (out.checked >= 10 && out.gone / out.checked > 0.6) { stats.detail = 'most checked events returned 404; assuming the site changed, nothing removed'; break }
      continue
    }
    if (!res.body) { out.unclear++; continue }
    // A page that lists several performances: check THIS row's performance (by its own key, else by its start time),
    // never the page's first one - that collapsed every performance onto the first date.
    const perfs = readEventPages(source.parser, res.body, res.finalUrl ?? row.source_url.split('#')[0], '')
    const ev = pickPerformance(perfs, row)
    // Several performances and none is this row's: not guessed and not removed here (a time the facts check moved,
    // or a performance taken off sale) - it is counted as unclear and looked at again next time.
    if (!ev) { out.unclear++; continue }
    if (anotherPage(row, row.source_url.split('#')[0], res.finalUrl, ev, stats)) { out.stillLive++; continue }
    const nowIso = new Date().toISOString(), dry = settings.mode !== 'live'
    if (isStatedOff(ev.status)) out.cancelledByPage++; else out.stillLive++
    const status = decideRowStatus(row, ev.status, source, stats, settings, nowIso)
    // A rescheduled event keeps its row; only its date moves (keptTimes says when a time we resolved stays).
    const times: { start_date?: string } = isStatedOff(ev.status) ? {} : keptTimes(row, ev.startDate, stats)
    if (dry) {
      if (status) stats.plan?.push({ action: status.status === row.status ? 'confirm' : 'status', title: row.title, start: row.start_date, url: row.source_url, detail: `${row.id}: ${row.status} to ${status.status}` })
      if (times.start_date && Date.parse(times.start_date) !== Date.parse(row.start_date)) stats.plan?.push({ action: 'update', title: row.title, start: row.start_date, url: row.source_url, detail: `${row.id}: start_date ${whenUk(row.start_date)} to ${whenUk(times.start_date)}` })
      continue
    }
    const { error } = await loose.from('events').update({ ...times, ...(status ?? {}), last_synced_at: nowIso }).eq('id', row.id)
    if (error) { stats.writeErrors = (stats.writeErrors ?? 0) + 1; if (status && takesOff(row, status)) stats.cancelled-- }
  }
  return out
}

// ── Clean one source: re-check every upcoming event it supplied ──────────────

async function cleanSource(db: DbClient, source: LocalEventSource, settings: Settings, deadline: number): Promise<SourceStats> {
  const loose = db as unknown as Loose
  const stats = emptyStats(settings.mode, 'clean')
  const { data: rows, error: rowsError } = await loose.from('events')
    .select(ROW_COLUMNS)
    .eq('source', source.event_source)
    .like('source_url', `${source.base_url}%`)
    .gte('start_date', new Date().toISOString())
    .in('status', LIVE_STATUSES)
    .order('last_synced_at', { ascending: true, nullsFirst: true })
    .limit(600)
  if (rowsError) throw new Error(`could not read the events we hold: ${rowsError.message}`)
  const list = (rows ?? []) as HeldRow[]
  stats.discovered = list.length
  const robots = await loadRobots(source.base_url)
  if (robots.unread) { stats.errors++; stats.detail = 'robots.txt could not be read, so no page was'; return stats }
  const pause = robots.crawlDelaySec ? Math.min(robots.crawlDelaySec, MAX_CRAWL_DELAY_SEC) * 1000 : REQUEST_DELAY_MS
  const result = await verifyEvents(source, loose, list, stats, settings, deadline, pause)
  stats.fetched = result.checked
  stats.events = result.stillLive
  stats.unclear = result.unclear
  stats.notAttempted = list.length - result.checked
  stats.listComplete = !stats.stoppedEarly
  return stats
}

// ── sync_log ─────────────────────────────────────────────────────────────────

async function logRun(db: DbClient, label: string, startedAt: string, found: number, status: 'ok' | 'error', error?: string): Promise<void> {
  try {
    const { error: failed } = await db.from('sync_log').insert({ city: label, started_at: startedAt, completed_at: new Date().toISOString(), events_synced: found, status, error: error ?? null })
    if (failed) console.error(`[local-events] sync_log write failed for "${label}" (non-fatal): ${failed.message}`)
  } catch (err) {
    console.error(`[local-events] sync_log write failed for "${label}" (non-fatal):`, err)
  }
}

// ── Try a new source before saving it ────────────────────────────────────────

export interface CandidateSource {
  base_url: string
  discovery: 'listing' | 'sitemap'
  discovery_url: string
  detail_pattern: string
  sitemap_child_pattern?: string | null
  page_param?: string | null
  page_size?: number | null
  parser?: string | null
}

export function slugKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
}

/** Reads a candidate site the way the sweep would and reports what it found, so a source is only saved if it works. */
export async function probeCandidateSource(c: CandidateSource, city: string): Promise<{
  discovered: number
  complete: boolean
  sample: Array<{ url: string; ok: boolean; title?: string; start?: string; venue?: string; city?: string; reason?: string }>
}> {
  const source: LocalEventSource = {
    id: 'probe', key: 'probe', city, label: 'probe', event_source: `${slugKey(city)}_council`, base_url: c.base_url.replace(/\/$/, ''),
    discovery: c.discovery, discovery_url: c.discovery_url, detail_pattern: c.detail_pattern,
    sitemap_child_pattern: c.sitemap_child_pattern || null, page_param: c.page_param || null, page_size: c.page_size ?? null,
    max_pages: 3, max_details_per_run: 0, parser: c.parser || 'jsonld', enabled: true, last_run_at: null, last_stats: null,
  }
  const found = source.discovery === 'sitemap' ? await discoverSitemap(source) : await discoverListing(source)
  const step = Math.max(1, Math.floor(found.entries.length / 6))
  const picks = found.entries.filter((_, i) => i % step === 0).slice(0, 6)
  const sample = await Promise.all(picks.map(async e => {
    const res = await fetchWithStatus(e.url)
    if (!res.body) return { url: e.url, ok: false, reason: `HTTP ${res.status ?? 'no response'}` }
    const ev = readEventPage(source.parser, res.body, e.url, city)
    if (!ev) return { url: e.url, ok: false, reason: isHtmlParser(source.parser) ? 'no upcoming date found on the page' : 'page has no schema.org Event markup' }
    return { url: e.url, ok: true, title: ev.title, start: ev.startDate, venue: ev.venueName, city: resolveEventCity(ev.city, city, { lat: ev.lat, lng: ev.lng }) ?? '(outside our cities)' }
  }))
  return { discovered: found.entries.length, complete: found.complete, sample }
}

// ── Entry point ──────────────────────────────────────────────────────────────

export interface SweepOptions {
  city?: string
  key?: string
  /** 'refresh' (default) reads new/due pages and removes dead events; 'clean' only re-checks the events already on the site. */
  action?: 'refresh' | 'clean'
  budgetMs?: number
  /** Report only: read and compare as usual, write nothing (no event, venue, page record, log or setting). */
  dry?: boolean
  /** At most this many pages read, and rows re-checked, per source. */
  maxPages?: number
}

export interface CouncilVerifyResult {
  mode: 'off' | 'dry' | 'live'
  status: 'skipped' | 'done'
  detail?: string
  candidates: number
  stillLive: number
  gone: number
  cancelledByCouncil: number
  unclear: number
  goneTitles: string[]
}

export async function syncCouncilEvents(opts: SweepOptions = {}): Promise<{
  sources: Array<{ key: string; label: string; city: string } & SourceStats>
  verify?: CouncilVerifyResult
  note?: string
}> {
  const admin = createAdminClient(), stored = await loadSettings(admin as unknown as Loose)
  const settings: Settings = opts.dry ? { ...stored, mode: 'dry' } : stored
  const report = settings.mode !== 'live'
  const db = report ? readOnlyDb(admin) : admin
  const loose = db as unknown as Loose
  const sources = await loadSources(db, { city: opts.city, key: opts.key })
  const deadline = Date.now() + (opts.budgetMs ?? DEFAULT_BUDGET_MS)
  const action = opts.action ?? 'refresh'
  const seen = new Map<string, HeldCopy[]>()   // by city: the same performance on two sites (Derby Market Hall + Derby LIVE) is added once per run
  const results: Array<{ key: string; label: string; city: string } & SourceStats> = []

  // One big tourism site could use a whole run (25 Dec 2026: each 4-hourly run reached one or two sources, so a lap of
  // all 50 took three days and Derby LIVE waited from 23 Dec while Snow White's run began). Each source now gets at most
  // a third of the run when others are waiting; a big site carries on where it stopped on its next turn.
  const perSourceMs = sources.length > 1 && !opts.key ? Math.max(60_000, Math.floor((opts.budgetMs ?? DEFAULT_BUDGET_MS) / 3)) : Infinity
  for (const source of sources) {
    if (Date.now() > deadline) break
    const startedAt = new Date().toISOString()
    const sourceDeadline = Math.min(deadline, Date.now() + perSourceMs)
    let stats: SourceStats
    try {
      stats = action === 'clean' ? await cleanSource(db, source, settings, sourceDeadline) : await refreshSource(db, source, settings, sourceDeadline, seen.get(source.event_source) ?? seen.set(source.event_source, []).get(source.event_source)!, opts.maxPages)
      settle(stats)
      if (!report) await logRun(db, `council:${source.key}`, startedAt, stats.events, stats.outcome === 'failed' || (stats.errors > 0 && stats.events === 0) ? 'error' : 'ok', stats.outcome === 'ok' ? undefined : `${stats.outcome}: ${stats.incomplete!.join('; ')}`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error(`[local-events] fatal error in "${source.label}":`, message)
      stats = { ...emptyStats(settings.mode, action), errors: 1, outcome: 'failed' as const, incomplete: ['it stopped with an error'], detail: `failed: ${message.slice(0, 200)}` }
      if (!report) await logRun(db, `council:${source.key}`, startedAt, 0, 'error', message)
    }
    if (!report) {
      const { error } = await loose.from('local_event_sources').update({ last_run_at: new Date().toISOString(), last_stats: stats }).eq('id', source.id)
      if (error) { stats.ledgerErrors = (stats.ledgerErrors ?? 0) + 1; settle(stats) }
    }
    results.push({ key: source.key, label: source.label, city: source.city, ...stats })
  }

  const verify: CouncilVerifyResult = {
    mode: settings.mode,
    status: results.length ? 'done' : 'skipped',
    detail: results.length ? undefined : 'no sources ran',
    candidates: results.reduce((n, r) => n + r.fetched, 0),
    stillLive: results.reduce((n, r) => n + r.events, 0),
    gone: results.reduce((n, r) => n + r.gone, 0),
    cancelledByCouncil: results.reduce((n, r) => n + r.cancelled, 0),
    unclear: results.reduce((n, r) => n + r.errors + (r.unclear ?? 0), 0),
    goneTitles: results.flatMap(r => r.goneTitles).slice(0, 15),
  }
  if (!report) try {
    await loose.from('council_sync_state').update({ last_stats: { ...verify, at: new Date().toISOString(), action, sources: results.length } }).eq('id', 1)
  } catch (err) {
    console.error('[local-events] could not save summary (non-fatal):', err instanceof Error ? err.message : err)
  }
  return { sources: results, verify, note: results.length < sources.length ? `time budget reached: ${sources.length - results.length} source(s) left for the next run` : undefined }
}
