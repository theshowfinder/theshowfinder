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
import { isSameShow } from './venueFamily'
import { canonicalVenueId, findSameVenueInCity } from './venueAlias'
import { ukDate } from './ukTime'
import { cleanThirdPartyLink } from './ownLinkAffiliate'
import { isStatedOff, statusChange } from './statusHold'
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
  heldOff?: number        // the page lists it as on; we hold it as cancelled or postponed. For a person
  sellerCancelled?: number // not added: its seller has cancelled it
  outOfArea?: number      // listed here before, now too far from every city we cover: left as it is, for a person
  heldOffTitles?: string[]
  goneTitles: string[]
  performances?: number   // performances read from pages that list several (one row each)
  aliases?: number        // pages reached under a second address and skipped
}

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
async function loadRobots(baseUrl: string): Promise<RobotsRules> {
  const res = await fetchWithStatus(absolute(baseUrl, '/robots.txt'), 'text/plain,*/*')
  return res.body ? parseRobots(res.body) : { allow: [], disallow: [], crawlDelaySec: null }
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

async function findOrCreateVenue(db: DbClient, ev: ScrapedLocalEvent, city: string): Promise<string | null> {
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

/**
 * The same show already on the site (from Ticketmaster, See Tickets, Gigsberg, or another local listing) is not added
 * a second time. Uses the site's one same-show rule (isSameShow, src/lib/venueFamily.ts): same act, same building, same
 * UK day, start within 45 minutes or time not announced; where the listing only names the town, only an exact act
 * match counts. The old check only looked 4 hours either side, so a listing with no time (stored as midnight) never
 * met the 7.30pm Ticketmaster show and was added again.
 */
async function isAlreadyListed(db: DbClient, ev: ScrapedLocalEvent, city: string): Promise<'listed' | 'seller-cancelled' | null> {
  const dayStart = startOfUkDayIso(Date.parse(ev.startDate))
  const dayEnd = new Date(Date.parse(dayStart) + 26 * 3_600_000).toISOString()   // covers a 25-hour clock-change day
  const { data, error } = await (db as unknown as Loose)
    .from('events')
    .select('id, title, start_date, source, source_url, status, gone:details->>removed_from_ticketmaster_at, venue:venues!inner(name, city, postcode, lat, lng), artists:event_artists(artist:artists(id, name))')
    .ilike('venue.city', city)
    .is('merged_into', null)
    .gte('start_date', dayStart)
    .lt('start_date', dayEnd)
    .limit(500)
  if (error) throw new Error(`could not check for a copy: ${error.message}`)   // unknown is not "new"
  const mine = { id: 'new', title: ev.title, start_date: ev.startDate, venue: { name: ev.venueName, city, postcode: ev.postcode, lat: ev.lat, lng: ev.lng } }
  type Row = { id: string; title: string; start_date: string; source: string | null; source_url: string | null; status: string; gone: string | null; venue: { name: string; city: string; postcode: string | null; lat: number | null; lng: number | null } | null; artists: Array<{ artist: { id: string; name: string | null } | null }> | null }
  const same = ((data ?? []) as Row[]).filter(r => r.venue && r.source_url !== ev.sourceUrl && ukDate(r.start_date) === ukDate(ev.startDate) && isSameShow(mine, { id: r.id, title: r.title, start_date: r.start_date, venue: r.venue, artists: (r.artists ?? []).flatMap(a => a.artist ? [a.artist] : []) }) === 'strong')
  if (same.some(r => ['upcoming', 'on_sale', 'sold_out'].includes(r.status))) return 'listed'
  // Its seller has it as cancelled or postponed. (Another listing site's copy, or one that only vanished, says nothing.)
  return same.some(r => isStatedOff(r.status) && !/_council$/.test(r.source ?? '') && !r.gone) ? 'seller-cancelled' : null
}

interface HeldRow { id: string; title: string; status: string; source_url: string; start_date: string; doors_time: string | null; details: Record<string, unknown> | null }

/** The start to keep for a row we hold: one set by hand or found on a seller's page stays while the day agrees. */
function keptTimes(row: HeldRow, startDate: string): { start_date: string } {
  const ukDay = (iso: string) => new Date(Date.parse(iso)).toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
  const sameDay = ukDay(row.start_date) === ukDay(startDate)
  const noTime = /T00:00/.test(new Date(Date.parse(startDate)).toLocaleString('sv-SE', { timeZone: 'Europe/London' }).replace(' ', 'T'))
  if (sameDay && (noTime || row.details?.time_source)) return { start_date: row.start_date }
  return { start_date: keepResolvedTimes({ start_date: row.start_date, doors_time: row.doors_time }, { start_date: startDate, doors_time: null }).start_date }
}

async function writeLocalEvent(db: DbClient, ev: ScrapedLocalEvent, source: LocalEventSource, city: string, row: HeldRow | undefined, stats: SourceStats): Promise<'written' | 'error'> {
  const loose = db as unknown as Loose, now = new Date().toISOString()
  const venueId = await findOrCreateVenue(db, ev, city)
  if (!venueId) return 'error'
  const fields = {
    title: ev.title,
    description: ev.description,
    category: ev.category ?? 'local',   // the page's own event type when it states one (localEventParsing.categoryFromSchema)
    venue_id: venueId,
    ...(ev.endDate !== undefined ? { end_date: ev.endDate } : {}),
    image_url: ev.imageUrl,
    own_ticket_url: cleanThirdPartyLink(ev.ticketUrl),
    last_synced_at: now,
  }
  const by = `council/${source.event_source}|${source.key}`
  let error: { message: string } | null
  if (row) {
    const status = statusChange(row, ev.status, by, 'council', now)
    if (status.held) { stats.heldOff = (stats.heldOff ?? 0) + 1; (stats.heldOffTitles ??= []).push(row.title.slice(0, 80)); stats.heldOffTitles.length = Math.min(15, stats.heldOffTitles.length) }
    // The status is written only when it changes: a listing's "on" does not take back a seller's "sold out".
    ({ error } = await loose.from('events').update({ ...fields, ...keptTimes(row, ev.startDate), ...(status.write ?? {}) }).eq('id', row.id))
  } else {
    const idSuffix = createHash('md5').update(ev.sourceUrl).digest('hex').slice(0, 8)
    const off = isStatedOff(ev.status)
    ;({ error } = await loose.from('events').insert({
      ...fields, slug: `${slugify(ev.title)}-${idSuffix}`, start_date: ev.startDate, currency: 'GBP', status: ev.status as EventStatus, is_featured: false,
      source: source.event_source, source_url: ev.sourceUrl,
      ...(off ? { details: { status_said: { said: ev.status, by, at: now } } } : {}),
    }))
  }
  if (error) {
    stats.writeErrors = (stats.writeErrors ?? 0) + 1
    console.error(`[local-events] event write failed for "${ev.title}" (${ev.sourceUrl}): ${error.message}`)
    return 'error'
  }
  return 'written'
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

async function writeLedger(loose: Loose, sourceKey: string, rows: Array<{ url: string; state: LedgerRow['state']; start_date?: string | null }>): Promise<void> {
  if (rows.length === 0) return
  const checked_at = new Date().toISOString()
  const { error } = await loose.from('local_event_urls').upsert(rows.map(r => ({ url: r.url, source_key: sourceKey, state: r.state, start_date: r.start_date ?? null, checked_at })), { onConflict: 'url' })
  if (error) console.error(`[local-events] ledger write failed for ${sourceKey}: ${error.message}`)
}

/** The rows this site gave us, by address. Throws when they cannot all be read: a row we failed to see is not new. */
async function loadHeld(loose: Loose, source: LocalEventSource): Promise<Map<string, HeldRow>> {
  const out = new Map<string, HeldRow>()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await loose.from('events').select('id, title, status, source_url, start_date, doors_time, details').eq('source', source.event_source).like('source_url', `${source.base_url}%`).order('id').range(from, from + 999)
    if (error) throw new Error(`could not read the events we hold: ${error.message}`)
    for (const r of (data ?? []) as HeldRow[]) out.set(r.source_url, r)
    if ((data ?? []).length < 1000) return out
  }
}

// ── Settings shared by every source ──────────────────────────────────────────

interface Settings { mode: 'off' | 'dry' | 'live'; cap: number }

async function loadSettings(loose: Loose): Promise<Settings> {
  const { data } = await loose.from('council_sync_state').select('mode, max_removals_per_run').eq('id', 1).maybeSingle()
  const st = data as { mode?: 'off' | 'dry' | 'live'; max_removals_per_run?: number } | null
  return { mode: st?.mode ?? 'dry', cap: Math.max(0, st?.max_removals_per_run ?? 20) }
}

function emptyStats(mode: Settings['mode'], action: SourceStats['action']): SourceStats {
  return {
    at: new Date().toISOString(), mode, action, discovered: 0, listComplete: false, fetched: 0, events: 0, duplicates: 0, noEvent: 0,
    past: 0, gone: 0, cancelled: 0, restored: 0, errors: 0, unseenLeft: 0, stoppedEarly: false, goneTitles: [],
  }
}

/** A page of an event we list has gone. Counted and named for a person; the event itself is not touched. */
function noteGone(title: string, stats: SourceStats): void {
  stats.gone++
  if (stats.goneTitles.length < 15) stats.goneTitles.push(title.slice(0, 80))
}

/** ok only when the whole list and every page tried were read, and every write was done. */
function outcomeOf(stats: SourceStats): NonNullable<SourceStats['outcome']> {
  if (stats.discovered === 0 && stats.errors > 0) return 'failed'
  return stats.errors || stats.writeErrors || stats.stoppedEarly || (stats.action === 'refresh' && !stats.listComplete) ? 'partial' : 'ok'
}

// ── Refresh one source ───────────────────────────────────────────────────────

async function refreshSource(db: DbClient, source: LocalEventSource, settings: Settings, deadline: number, seen: Set<string>): Promise<SourceStats> {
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
  const allowedEntries = found.entries.filter(e => robotsAllows(robots, pathOf(e.url)))
  stats.robotsSkipped = found.entries.length - allowedEntries.length
  const crawlDelaySec = robots.crawlDelaySec ? Math.min(robots.crawlDelaySec, MAX_CRAWL_DELAY_SEC) : null
  stats.crawlDelaySec = crawlDelaySec
  const concurrency = crawlDelaySec ? 1 : DETAIL_CONCURRENCY
  const pause = crawlDelaySec ? crawlDelaySec * 1000 : REQUEST_DELAY_MS
  const toFetch = chooseUrlsToFetch(allowedEntries, ledger, Date.now(), source.max_details_per_run)

  const now = Date.now()
  const written = new Set<string>()
  const refreshed = new Set<string>()   // event rows written this run (not re-checked again below)
  const discovered = new Set(found.entries.map(e => e.url))
  let knownChecked = 0, knownGone = 0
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
      let wroteAny = false, failed = false
      for (const ev of upcoming) {
        // Same show on two sites of one source is written once a run. Performances of one show on the same day are
        // told apart by their start time, so a matinee and an evening show are never merged.
        const key = `${source.event_source}|${ev.title.toLowerCase().replace(/[^a-z0-9]+/g, '')}|${all.length > 1 ? ev.startDate.slice(0, 16) : ev.startDate.slice(0, 10)}`
        if (seen.has(key)) { stats.duplicates++; continue }
        seen.add(key)
        const pageRows = [...(rowsOf.get(page.url.split('#')[0]) ?? []), ...(ev.performanceKey && held.has(ev.performanceKey) ? [held.get(ev.performanceKey)!] : [])]
        ev.sourceUrl = storedKey(ev, page.url, pageRows)
        const row = held.get(ev.sourceUrl)
        try {
          const copy = row ? null : await isAlreadyListed(db, ev, city)
          if (copy === 'listed') { stats.duplicates++; continue }
          if (copy === 'seller-cancelled') { stats.sellerCancelled = (stats.sellerCancelled ?? 0) + 1; continue }
          if (await writeLocalEvent(db, ev, source, city, row, stats) === 'written') { stats.events++; wroteAny = true; refreshed.add(ev.sourceUrl) } else { failed = true }
        } catch (e) { failed = true; console.error(`[local-events] ${source.key} "${ev.title}": ${e instanceof Error ? e.message : e}`) }
      }
      if (failed) stats.errors++
      // The ledger keeps the LAST performance, so the page is re-checked until the run is over (chooseUrlsToFetch).
      ledgerRows.push({ url: page.url, state: wroteAny || !failed ? 'event' : 'noevent', start_date: last })
    }))

    await writeLedger(loose, source.key, ledgerRows)
    for (const r of ledgerRows) written.add(r.url)
    await sleep(pause)
  }

  stats.unseenLeft = found.entries.filter(e => !ledger.has(e.url) && !written.has(e.url)).length

  // Events the site no longer lists at all (only trusted when the whole list was read this run).
  if (found.complete && Date.now() < deadline) {
    const listed = new Set(found.entries.map(e => e.url))
    const { data: rows } = await loose.from('events')
      .select('id, title, status, source_url, start_date, doors_time, details')
      .eq('source', source.event_source)
      .like('source_url', `${source.base_url}%`)
      .gte('start_date', new Date().toISOString())
      .in('status', LIVE_STATUSES)
      .order('last_synced_at', { ascending: true, nullsFirst: true })
      .limit(500)
    // A page found gone in the last week is not asked again: those rows stay listed now, and would fill every run.
    const goneLately = (url: string) => { const l = ledger.get(url.split('#')[0]); return l?.state === 'gone' && Date.parse(l.checked_at) > now - 7 * 86_400_000 }
    const dropped = ((rows ?? []) as HeldRow[]).filter(r => !listed.has(r.source_url) && !listed.has(r.source_url.split('#')[0]) && !refreshed.has(r.source_url) && !goneLately(r.source_url)).slice(0, MAX_VERIFY_PER_SOURCE)
    await verifyEvents(source, loose, dropped, stats, settings, deadline, pause)
  }
  return stats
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
      await writeLedger(loose, source.key, [{ url: row.source_url.split('#')[0], state: 'gone' }])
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
    const nowIso = new Date().toISOString()
    if (ev.status === 'cancelled') {
      out.cancelledByPage++
      noteGone(row.title, stats)
      if (settings.mode !== 'live') continue
      if (stats.cancelled >= settings.cap) { stats.detail = `cap of ${settings.cap} cancellations per run reached; the rest next run`; continue }
      const c = statusChange(row, 'cancelled', `council/${source.event_source}|${source.key}`, 'council', nowIso)
      if (!c.write) continue
      const { error } = await loose.from('events').update({ ...c.write, last_synced_at: nowIso }).eq('id', row.id)
      if (error) stats.writeErrors = (stats.writeErrors ?? 0) + 1; else stats.cancelled++
    } else {
      out.stillLive++
      if (settings.mode === 'live') {
        // A rescheduled event keeps its row; only its date moves (keptTimes says when a time we resolved stays).
        const { error } = await loose.from('events').update({ ...keptTimes(row, ev.startDate), last_synced_at: nowIso }).eq('id', row.id)
        if (error) stats.writeErrors = (stats.writeErrors ?? 0) + 1
      }
    }
  }
  return out
}

// ── Clean one source: re-check every upcoming event it supplied ──────────────

async function cleanSource(db: DbClient, source: LocalEventSource, settings: Settings, deadline: number): Promise<SourceStats> {
  const loose = db as unknown as Loose
  const stats = emptyStats(settings.mode, 'clean')
  const { data: rows, error: rowsError } = await loose.from('events')
    .select('id, title, status, source_url, start_date, doors_time, details')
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
  const pause = robots.crawlDelaySec ? Math.min(robots.crawlDelaySec, MAX_CRAWL_DELAY_SEC) * 1000 : REQUEST_DELAY_MS
  const result = await verifyEvents(source, loose, list, stats, settings, deadline, pause)
  stats.fetched = result.checked
  stats.events = result.stillLive
  stats.errors = result.unclear
  stats.listComplete = !stats.stoppedEarly
  return stats
}

// ── sync_log ─────────────────────────────────────────────────────────────────

async function logRun(db: DbClient, label: string, startedAt: string, found: number, status: 'ok' | 'error', error?: string): Promise<void> {
  try {
    await db.from('sync_log').insert({ city: label, started_at: startedAt, completed_at: new Date().toISOString(), events_synced: found, status, error: error ?? null })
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
  const db = createAdminClient()
  const loose = db as unknown as Loose
  const settings = await loadSettings(loose)
  const sources = await loadSources(db, { city: opts.city, key: opts.key })
  const deadline = Date.now() + (opts.budgetMs ?? DEFAULT_BUDGET_MS)
  const action = opts.action ?? 'refresh'
  const seen = new Set<string>()   // same event on two sites of one source (Derby Market Hall + Derby LIVE) is written once per run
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
      stats = action === 'clean' ? await cleanSource(db, source, settings, sourceDeadline) : await refreshSource(db, source, settings, sourceDeadline, seen)
      stats.outcome = outcomeOf(stats)
      await logRun(db, `council:${source.key}`, startedAt, stats.events, stats.outcome === 'failed' || (stats.errors > 0 && stats.events === 0) ? 'error' : 'ok', stats.outcome === 'ok' ? undefined : `${stats.outcome}: ${stats.errors} not read, ${stats.writeErrors ?? 0} not written${stats.stoppedEarly ? ', stopped at the time limit' : ''}`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error(`[local-events] fatal error in "${source.label}":`, message)
      stats = { ...emptyStats(settings.mode, action), errors: 1, outcome: 'failed' as const, detail: `failed: ${message.slice(0, 200)}` }
      await logRun(db, `council:${source.key}`, startedAt, 0, 'error', message)
    }
    await loose.from('local_event_sources').update({ last_run_at: new Date().toISOString(), last_stats: stats }).eq('id', source.id)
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
    unclear: results.reduce((n, r) => n + r.errors, 0),
    goneTitles: results.flatMap(r => r.goneTitles).slice(0, 15),
  }
  try {
    await loose.from('council_sync_state').update({ last_stats: { ...verify, at: new Date().toISOString(), action, sources: results.length } }).eq('id', 1)
  } catch (err) {
    console.error('[local-events] could not save summary (non-fatal):', err instanceof Error ? err.message : err)
  }
  return { sources: results, verify, note: results.length < sources.length ? `time budget reached: ${sources.length - results.length} source(s) left for the next run` : undefined }
}
