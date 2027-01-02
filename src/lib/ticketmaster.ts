import { keepResolvedTimes } from './timeResolve.ts'
import { parseDoorsTime } from './doorsTime.ts'
import { createAdminClient } from '@/lib/supabase/admin'
import { buildFallbackDescription, cleanSourceDescription } from '@/lib/eventDescription'
import { isKnownWestEndShow } from '@/lib/seeTicketsWestEnd'
import { isDartsTitle } from '@/lib/eventTitles'
import type { EventCategory } from '@/lib/types/database'
import { CITIES } from '@/lib/cities'
import {
  MAX_PERFORMANCES_PER_DAY,
  countSlotSiblings,
  normalizeSlotTitle,
  londonDay,
  sameDayWindow,
} from '@/lib/timeSlotCap'

import { mapTicketmasterStatus, cancelledByTitle, postponedByTitle } from '@/lib/ticketmasterStatus'
import { eveningFix, londonToUtcIso } from '@/lib/feedImportRules'
import { keepPersonsWord } from '@/lib/statusHold'
import { extractEventDetails, extractVenueDetails, detailsKey, type TMEventExtras, type TMVenueExtras } from '@/lib/eventDetails'
import { canonicalVenueId } from '@/lib/venueAlias'
import { isStockTmImage } from '@/lib/eventImages'

export type DbClient = ReturnType<typeof createAdminClient>

// ── Ticketmaster API types ──────────────────────────────────────────────────

interface TMVenue extends TMVenueExtras {
  id: string
  name: string
  address?: { line1?: string; line2?: string }
  city?: { name: string }
  state?: { name: string; stateCode: string }
  postalCode?: string
  location?: { latitude: string; longitude: string }
  url?: string
}

interface TMAttraction {
  id: string
  name: string
  images?: TMImage[]
  classifications?: TMClassification[]
}

interface TMClassification {
  primary?: boolean
  segment?: { id: string; name: string }
  genre?: { id: string; name: string }
  subGenre?: { id: string; name: string }
}

interface TMImage {
  url: string
  ratio?: string
  width?: number
  height?: number
  fallback?: boolean
}

interface TMPriceRange {
  type: string
  currency: string
  min: number
  max: number
}

export interface TMEvent extends TMEventExtras {
  id: string
  name: string
  url?: string
  dates?: {
    start?: { localDate?: string; localTime?: string; dateTime?: string }
    status?: { code: string }
  }
  sales?: {
    public?:   { startDateTime?: string; endDateTime?: string }
    presales?: Array<{ name?: string; startDateTime?: string; endDateTime?: string }>
  }
  images?: TMImage[]
  priceRanges?: TMPriceRange[]
  classifications?: TMClassification[]
  info?: string
  pleaseNote?: string
  _embedded?: {
    venues?: TMVenue[]
    attractions?: TMAttraction[]
  }
}

interface TMResponse {
  _embedded?: { events?: TMEvent[] }
  page?: { size: number; totalElements: number; totalPages: number; number: number }
  fault?: { faultstring: string }
  errors?: Array<{ code: string; detail: string }>
}

// ── Config ──────────────────────────────────────────────────────────────────

export const TM_BASE       = 'https://app.ticketmaster.com/discovery/v2'
export const RATE_LIMIT_MS = 300   // ms between API calls
const EVENT_HORIZON_MONTHS = 24
const EVENT_BAND_DAYS = 90

export interface SegmentQuery {
  classificationName: string
  dbCategory: EventCategory
}

// Primary segment fetches (Music, Arts & Theatre, Sports, Family)
// Comedy is fetched separately as a genre search
export const SEGMENT_QUERIES: SegmentQuery[] = [
  { classificationName: 'music',          dbCategory: 'concert' },
  { classificationName: 'arts & theatre', dbCategory: 'theatre' },
  { classificationName: 'sports',         dbCategory: 'sports'  },
  { classificationName: 'family',         dbCategory: 'family'  },
  { classificationName: 'comedy',         dbCategory: 'comedy'  },
]

// ── Helpers ─────────────────────────────────────────────────────────────────

function slugify(str: string | null | undefined): string {
  return (str ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '')
    .substring(0, 80)
}

// Ticketmaster's venue.city.name is inconsistent in ways that silently break
// the /cities/[city] pages, which match on an exact (trimmed) city name:
//   - stray leading/trailing whitespace ("Norwich ", " London") — by far the
//     most common case, seen across dozens of cities
//   - the full official name where our CITIES list uses the short form
//     ("Newcastle upon Tyne" / "Newcastle Upon Tyne" vs "Newcastle")
//   - an appended postcode ("Newcastle upon Tyne, NE1 2PQ")
// This normalizes at write time so every future sync stores the clean form;
// see supabase/migration_018_normalize_venue_city.sql for the one-time
// backfill of rows written before this existed.
const CITY_ALIASES: Record<string, string> = {
  'newcastle upon tyne': 'Newcastle',
}

function normalizeCityName(raw: string): string {
  let city = raw
    .trim()
    .replace(/\s+/g, ' ')                          // collapse repeated whitespace
    .replace(/,?\s*[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i, '') // drop trailing UK postcode
    .replace(/,\s*$/, '')                          // drop a now-dangling trailing comma
    .trim()

  // Match aliases hyphen-insensitively (Ticketmaster sometimes sends
  // "Newcastle-upon-Tyne") without changing hyphenation of cities that are
  // hyphenated in their own right (e.g. "Stoke-on-Trent", which has no
  // alias entry and so passes through untouched).
  const aliasKey = city.toLowerCase().replace(/-/g, ' ').replace(/\s+/g, ' ').trim()
  const alias = CITY_ALIASES[aliasKey]
  if (alias) city = alias

  return city
}

function getBestImage(images: TMImage[] | undefined): string | null {
  if (!images?.length) return null
  const ok = (i: TMImage) => !i.fallback

  // Best: standard 1024×576 JPEG from Ticketmaster CDN (TABLET_LANDSCAPE_16_9)
  // Explicitly avoid the 2048px LARGE variant and raw SOURCE files.
  const standard = images.find(i =>
    ok(i) && i.ratio === '16_9' &&
    i.url.includes('TABLET_LANDSCAPE_16_9') && i.url.endsWith('.jpg')
  )
  if (standard) return standard.url

  // Second: any 16:9 JPEG between 640-1400px (medium quality, fast loading)
  const mid = images.find(i =>
    ok(i) && i.ratio === '16_9' &&
    (i.width ?? 0) >= 640 && (i.width ?? 9999) <= 1400 &&
    i.url.endsWith('.jpg')
  )
  if (mid) return mid.url

  // Third: any 16:9 JPEG at all
  const anyJpg = images.find(i => ok(i) && i.ratio === '16_9' && i.url.endsWith('.jpg'))
  if (anyJpg) return anyJpg.url

  // Fallback: CDN-transformed URLs (Universe.com etc.) — valid but no .jpg extension
  const any169 = images.find(i => ok(i) && i.ratio === '16_9')
  if (any169) return any169.url

  return images.find(ok)?.url ?? images[0]?.url ?? null
}

export function mapCategory(event: TMEvent, defaultCategory: EventCategory): EventCategory {
  const cls     = event.classifications?.[0]
  const seg     = cls?.segment?.name ?? ''
  const genre   = (cls?.genre?.name ?? '').toLowerCase()
  const subGenre = (cls?.subGenre?.name ?? '').toLowerCase()

  // Darts is a sport, whatever genre the feed files it under.
  if (isDartsTitle(event.name)) return 'sports'

  if (genre.includes('comedy') || subGenre.includes('comedy')) {
    // A West End play tagged Comedy by Ticketmaster is still theatre, not stand-up.
    return isKnownWestEndShow(event.name, event._embedded?.venues?.[0]?.name) ? 'theatre' : 'comedy'
  }
  if (seg === 'Music')          return 'concert'
  if (seg === 'Sports')         return 'sports'
  if (seg === 'Family')         return 'family'
  if (seg === 'Arts & Theatre') return 'theatre'
  return defaultCategory
}

function buildStartDate(event: TMEvent): string | null {
  const start = event.dates?.start
  if (!start) return null
  if (start.dateTime) return start.dateTime
  if (start.localDate) {
    const time = start.localTime ?? '19:00:00'
    return `${start.localDate}T${time}`
  }
  return null
}

function mapStatus(event: TMEvent): ReturnType<typeof mapTicketmasterStatus> {
  if (cancelledByTitle(event.name)) return 'cancelled'
  if (postponedByTitle(event.name)) return 'postponed'
  return mapTicketmasterStatus(event.dates?.status?.code, !!event.priceRanges?.length, event.sales?.public?.startDateTime)
}

export function sleep(ms: number) {
  return new Promise(r => setTimeout(r, ms))
}

// ── Ticketmaster API fetch ───────────────────────────────────────────────────

// Every TM fetch reports back what actually happened, not just the events —
// this is what lets the sync tell "Ticketmaster genuinely has nothing here"
// apart from "we got rate-limited and silently came back empty", which used
// to be indistinguishable and made real coverage gaps impossible to diagnose.
type FetchStatus = 'ok' | 'rate_limited' | 'http_error' | 'api_fault' | 'network_error'

export interface FetchResult {
  events:      TMEvent[]
  totalPages:  number
  totalElements?: number  // total matches for the query (used by the national sweep to split windows)
  status:      FetchStatus
  detail?:     string   // present when status !== 'ok'
}

// Shared fetch + retry logic for both fetchTMPage and fetchOnSaleSoonPage.
// TM's Discovery API enforces a daily request quota; when it's exhausted,
// requests return 429s that previously were treated identically to "no
// events found", silently dropping whatever that request would have found.
// One retry after a short backoff absorbs a transient per-second rate-limit
// bump; a 429 that persists past the retry is reported as 'rate_limited' so
// the caller can log it distinctly instead of it vanishing into "0 events".
async function fetchWithRetry(url: URL, label: string): Promise<FetchResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response
    try {
      res = await fetch(url.toString(), { cache: 'no-store' })
    } catch (err) {
      console.error(`[TM] Network error fetching ${label}:`, err)
      return { events: [], totalPages: 0, status: 'network_error', detail: String(err) }
    }

    if (res.status === 429) {
      if (attempt === 0) {
        console.warn(`[TM] 429 rate-limited on ${label} — retrying once after backoff`)
        await sleep(2000)
        continue
      }
      console.error(`[TM] 429 rate-limited on ${label} — still limited after retry`)
      return { events: [], totalPages: 0, status: 'rate_limited', detail: 'HTTP 429 after retry' }
    }

    if (!res.ok) {
      console.error(`[TM] HTTP ${res.status} for ${label}`)
      return { events: [], totalPages: 0, status: 'http_error', detail: `HTTP ${res.status}` }
    }

    const json: TMResponse = await res.json()

    if (json.fault) {
      console.error(`[TM] API fault for ${label}: ${json.fault.faultstring}`)
      return { events: [], totalPages: 0, status: 'api_fault', detail: json.fault.faultstring }
    }
    if (json.errors?.length) {
      console.error(`[TM] API error for ${label}: ${json.errors[0].detail}`)
      return { events: [], totalPages: 0, status: 'api_fault', detail: json.errors[0].detail }
    }

    return {
      events:     json._embedded?.events ?? [],
      totalPages: json.page?.totalPages  ?? 0,
      totalElements: json.page?.totalElements ?? 0,
      status:     'ok',
    }
  }
  // Unreachable, but keeps TS satisfied
  return { events: [], totalPages: 0, status: 'network_error', detail: 'unreachable' }
}

export async function fetchTMPage(
  classificationName: string,
  page: number,
  startDateTime: string,
  endDateTime: string,
  city?: string,
  keyword?: string,
): Promise<FetchResult> {
  const url = new URL(`${TM_BASE}/events.json`)
  url.searchParams.set('apikey',             process.env.TICKETMASTER_API_KEY!)
  url.searchParams.set('countryCode',        'GB')
  url.searchParams.set('classificationName', classificationName)
  url.searchParams.set('size',               '200')
  url.searchParams.set('page',               String(page))
  url.searchParams.set('locale',             'en-us')
  url.searchParams.set('sort',               'date,asc')
  url.searchParams.set('startDateTime',      startDateTime)
  url.searchParams.set('endDateTime',        endDateTime)
  if (city) url.searchParams.set('city', city)
  if (keyword) url.searchParams.set('keyword', keyword)

  return fetchWithRetry(url, `"${classificationName}" page ${page}`)
}

// ── Venue upsert ─────────────────────────────────────────────────────────────

async function upsertVenue(db: DbClient, tmVenue: TMVenue, cache?: Map<string, string>): Promise<string | null> {
  if (cache?.has(tmVenue.id)) return cache.get(tmVenue.id)!
  const id = await upsertVenueUncached(db, tmVenue)
  if (id && cache) cache.set(tmVenue.id, id)
  return id
}

async function upsertVenueUncached(db: DbClient, tmVenue: TMVenue): Promise<string | null> {
  if (!tmVenue.name) return null  // some TM venues have no name; skip them
  const city = normalizeCityName(tmVenue.city?.name ?? 'Unknown')
  const baseSlug = slugify(`${tmVenue.name}-${city}`)

  // 1. Look up by TM venue ID (fastest path on repeat runs)
  const { data: byTmId } = await db
    .from('venues')
    .select('id, details')
    .eq('ticketmaster_id', tmVenue.id)
    .maybeSingle()
  if (byTmId) {
    // Keep practical venue info (parking, access, child policy) current. This
    // lookup runs once per venue per sync, so only write when it changed.
    const extracted = extractVenueDetails(tmVenue)
    // Keep the duplicate_of marker (src/lib/venueAlias.ts) when refreshing details, or the merge would be undone.
    const duplicateOf = (byTmId.details as Record<string, unknown> | null)?.duplicate_of
    const details = extracted && typeof duplicateOf === 'string' ? { ...extracted, duplicate_of: duplicateOf } : extracted
    if (details && detailsKey(details) !== detailsKey(byTmId.details as object | null)) {
      const { error: detailsError } = await db.from('venues').update({ details }).eq('id', byTmId.id)
      if (detailsError) console.error(`[venue] details update failed for "${tmVenue.name}": ${detailsError.message}`)
    }
    return canonicalVenueId(db, byTmId.id)
  }

  // 2. Look up by slug (covers venues from seed data)
  const { data: bySlug } = await db
    .from('venues')
    .select('id')
    .eq('slug', baseSlug)
    .maybeSingle()
  if (bySlug) {
    // Back-fill the ticketmaster_id if missing
    await db.from('venues').update({ ticketmaster_id: tmVenue.id }).eq('id', bySlug.id)
    return canonicalVenueId(db, bySlug.id)
  }

  // 3. Insert new venue
  const slug = baseSlug
  const venueData = {
    name:            tmVenue.name,
    slug,
    address:         tmVenue.address?.line1 ?? tmVenue.address?.line2 ?? 'See venue website',
    city,
    postcode:        tmVenue.postalCode ?? '',
    country:         'GB',
    lat:             tmVenue.location?.latitude  ? parseFloat(tmVenue.location.latitude)  : null,
    lng:             tmVenue.location?.longitude ? parseFloat(tmVenue.location.longitude) : null,
    website:         tmVenue.url ?? null,
    ticketmaster_id: tmVenue.id,
    details:         extractVenueDetails(tmVenue),
  }

  const { data, error } = await db.from('venues').insert(venueData).select('id').single()

  if (error) {
    if (error.code === '23505') {
      // Slug collision — append TM ID suffix and retry
      const fallbackSlug = `${baseSlug}-${tmVenue.id.slice(-6)}`
      const { data: retry } = await db
        .from('venues')
        .insert({ ...venueData, slug: fallbackSlug })
        .select('id')
        .single()
      return retry?.id ?? null
    }
    console.error(`[venue] insert failed for "${tmVenue.name}": ${error.message}`)
    return null
  }

  return data?.id ?? null
}

// ── Sale data helpers ────────────────────────────────────────────────────────

interface PresaleInfo {
  presale_start: string | null
  presale_end:   string | null
  presale_name:  string | null
}

function buildPresaleInfo(tmEvent: TMEvent): PresaleInfo {
  const presales = tmEvent.sales?.presales ?? []
  if (!presales.length) return { presale_start: null, presale_end: null, presale_name: null }

  // Find the earliest presale by startDateTime
  let earliest = presales[0]
  for (const p of presales) {
    if (p.startDateTime && (!earliest.startDateTime || p.startDateTime < earliest.startDateTime)) {
      earliest = p
    }
  }

  return {
    presale_start: earliest.startDateTime ?? null,
    presale_end:   earliest.endDateTime   ?? null,
    presale_name:  earliest.name          ?? null,
  }
}

// ── Artist / event_artists upsert ────────────────────────────────────────────

// Only writes the fields TM actually gives us. bio, tour_name, onsale_date,
// tickets_url, is_featured, gigsberg_url, viagogo_url, stubhub_url, and
// vivid_seats_url are manually curated per artist and must never be
// overwritten by the daily sync.
async function upsertArtist(db: DbClient, attraction: TMAttraction, cache: Map<string, string>): Promise<string | null> {
  if (cache.has(attraction.id)) return cache.get(attraction.id)!

  const slug = `${slugify(attraction.name)}-${attraction.id.slice(-8)}`
  const imageUrl = getBestImage(attraction.images)

  const { data, error } = await db
    .from('artists')
    .upsert(
      { name: attraction.name, slug, ticketmaster_id: attraction.id, image_url: imageUrl },
      { onConflict: 'ticketmaster_id' },
    )
    .select('id')
    .single()

  if (!error) {
    const id = data?.id ?? null
    if (id) cache.set(attraction.id, id)
    return id
  }

  // A row with this slug can already exist without a ticketmaster_id (e.g. a
  // manually curated artist added before this attraction was synced), which
  // the upsert above can't see since it only resolves conflicts on
  // ticketmaster_id. Fall back to matching that row by slug and attach the
  // ticketmaster_id to it instead of trying to insert a second row.
  if (error.code === '23505' && error.message.includes('artists_slug_key')) {
    const { data: existing, error: fetchError } = await db
      .from('artists')
      .select('id')
      .eq('slug', slug)
      .single()

    if (!fetchError && existing?.id) {
      const { error: updateError } = await db
        .from('artists')
        .update({ ticketmaster_id: attraction.id, image_url: imageUrl })
        .eq('id', existing.id)

      if (!updateError) {
        cache.set(attraction.id, existing.id)
        return existing.id
      }
      console.error(`[artist] slug-fallback update failed for "${attraction.name}" (${attraction.id}): ${updateError.message}`)
      return null
    }
  }

  console.error(`[artist] upsert failed for "${attraction.name}" (${attraction.id}): ${error.message}`)
  return null
}

async function upsertEventArtists(
  db: DbClient,
  eventId: string,
  attractions: TMAttraction[] | undefined,
  artistCache: Map<string, string>,
): Promise<void> {
  if (!attractions?.length) return

  for (let i = 0; i < attractions.length; i++) {
    // Some Ticketmaster attractions arrive with no name; artists.name is NOT NULL, so skip them
    // quietly instead of logging a failed upsert on every sync.
    if (!attractions[i]?.name?.trim()) continue
    const artistId = await upsertArtist(db, attractions[i], artistCache)
    if (!artistId) continue

    const { error } = await db
      .from('event_artists')
      .upsert(
        { event_id: eventId, artist_id: artistId, is_headliner: i === 0, order: i },
        { onConflict: 'event_id,artist_id' },
      )
    if (error) {
      console.error(`[event_artists] upsert failed for event ${eventId} / artist ${artistId}: ${error.message}`)
    }
  }
}

// ── Event upsert ─────────────────────────────────────────────────────────────

// Postgres returns timestamptz as "2026-11-20T20:00:00+00:00" while Ticketmaster sends
// "2026-11-20T20:00:00Z". As strings those never match, which made every event look changed
// and forced the slow full-write path on every sync. Compare the instants instead.
function sameInstant(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a == null || b == null) return a == null && b == null
  const ta = new Date(a).getTime()
  const tb = new Date(b).getTime()
  if (Number.isNaN(ta) || Number.isNaN(tb)) return a === b
  return ta === tb
}

type UpsertResult = 'inserted' | 'updated' | 'skipped' | 'error'

export const EXISTING_EVENT_COLUMNS = 'id, title, slug, category, venue_id, start_date, onsale_date, public_onsale_start, public_onsale_end, presale_start, presale_end, presale_name, image_url, description, price_from, price_to, currency, tickets_url, status, ticketmaster_id, doors_time, details'

export type ExistingEventSnapshot = {
  id: string
  title: string
  slug: string
  category: EventCategory
  venue_id: string
  start_date: string
  onsale_date: string | null
  public_onsale_start: string | null
  public_onsale_end: string | null
  presale_start: string | null
  presale_end: string | null
  presale_name: string | null
  image_url: string | null
  description: string | null
  price_from: number | null
  price_to: number | null
  currency: string
  tickets_url: string | null
  status: string
  ticketmaster_id: string | null
  doors_time: string | null
  details: object | null
}


// Per-run time-slot accounting, keyed by the run's eventCache (each sync run
// creates exactly one). Events are processed concurrently, so each
// title+venue+day group gets one baseline DB count (taken before any insert of
// this run) plus a synchronous ticket counter; that keeps the cap exact even
// when 40 slots of the same attraction are in flight at once.
interface SlotGroupState { baseline: Promise<number>; taken: number }
const slotStates = new WeakMap<object, Map<string, SlotGroupState>>()

async function exceedsTimeSlotCap(
  db: DbClient,
  runKey: object,
  venueId: string,
  title: string,
  startDate: string,
): Promise<boolean> {
  let groups = slotStates.get(runKey)
  if (!groups) { groups = new Map(); slotStates.set(runKey, groups) }

  const key = `${venueId}|${normalizeSlotTitle(title)}|${londonDay(startDate)}`
  let state = groups.get(key)
  if (!state) {
    const { from, to } = sameDayWindow(startDate)
    const candidate = { title, start_date: startDate }
    state = {
      taken: 0,
      baseline: (async () => {
        const { data, error } = await db
          .from('events')
          .select('title, start_date')
          .eq('venue_id', venueId)
          .gte('start_date', from)
          .lte('start_date', to)
          .limit(1000)
        // If the lookup fails, do not drop events: treat the group as empty.
        if (error || !data) return 0
        return countSlotSiblings(candidate, data as { title: string; start_date: string }[])
      })(),
    }
    groups.set(key, state)
  }

  const ticket = state.taken++
  const baseline = await state.baseline
  return baseline + ticket >= MAX_PERFORMANCES_PER_DAY
}

async function upsertEvent(
  db: DbClient,
  tmEvent: TMEvent,
  venueId: string,
  defaultCategory: EventCategory,
  artistCache: Map<string, string>,
  eventCache: Map<string, ExistingEventSnapshot | null>,
  touchIds?: string[],
): Promise<UpsertResult> {
  const category    = mapCategory(tmEvent, defaultCategory)
  // A gig or comedy night Ticketmaster lists at 07:30 is almost always 7:30pm typed without pm (Chris, 18 Dec 2026):
  // read it as the evening (feedImportRules.eveningFix), from the local date and time.
  const local = tmEvent.dates?.start
  const fixedTime = local?.localDate && local.localTime ? eveningFix(local.localTime, { category, title: tmEvent.name, venue: tmEvent._embedded?.venues?.[0]?.name ?? null }) : null
  const startDate = local?.localDate && fixedTime && fixedTime !== local.localTime ? londonToUtcIso(local.localDate, fixedTime) : buildStartDate(tmEvent)
  if (!startDate) return 'skipped'
  const price       = tmEvent.priceRanges?.find(p => p.type === 'standard') ?? tmEvent.priceRanges?.[0]
  const presaleInfo = buildPresaleInfo(tmEvent)
  const pubStart    = tmEvent.sales?.public?.startDateTime ?? null
  const pubEnd      = tmEvent.sales?.public?.endDateTime   ?? null

  // Slug uses TM event ID suffix → guaranteed unique
  const slug = `${slugify(tmEvent.name)}-${tmEvent.id.slice(-8)}`

  // Prefer Ticketmaster's own description text when they supply it (only a
  // minority of events); otherwise synthesize one from data we already have
  // so every event gets a unique, non-empty description for SEO/schema.org.
  const tmVenue     = tmEvent._embedded?.venues?.[0]
  const sourceText  = tmEvent.info?.trim() || tmEvent.pleaseNote?.trim() || ''
  const description = sourceText
    ? cleanSourceDescription(sourceText)
    : buildFallbackDescription({
        title:     tmEvent.name,
        venueName: tmVenue?.name ?? null,
        city:      tmVenue?.city?.name ? normalizeCityName(tmVenue.city.name) : null,
        startDate,
        category,
      })

  const eventData = {
    title:               tmEvent.name,
    slug,
    category,
    venue_id:            venueId,
    start_date:          startDate,
    onsale_date:         pubStart,           // backwards-compat alias
    public_onsale_start: pubStart,
    public_onsale_end:   pubEnd,
    presale_start:       presaleInfo.presale_start,
    presale_end:         presaleInfo.presale_end,
    presale_name:        presaleInfo.presale_name,
    last_synced_at:      new Date().toISOString(),
    image_url:           getBestImage(tmEvent.images),
    description,
    price_from:          price?.min      ?? null,
    price_to:            price?.max      ?? null,
    currency:            price?.currency ?? 'GBP',
    tickets_url:         tmEvent.url     ?? null,
    status:              mapStatus(tmEvent),
    ticketmaster_id:     tmEvent.id,
    doors_time:          tmEvent.doorsTimes?.dateTime ?? parseDoorsTime(sourceText, startDate),
    details:             extractEventDetails(tmEvent),
  }

  let existing = eventCache.get(tmEvent.id)
  if (existing === undefined) {
    const { data: current } = await db
      .from('events')
      .select(EXISTING_EVENT_COLUMNS)
      .eq('ticketmaster_id', tmEvent.id)
      .maybeSingle()
    existing = (current as ExistingEventSnapshot | null) ?? null
    eventCache.set(tmEvent.id, existing)
  }
  // A show keeps the address it was first given. Ticketmaster renames shows (title changes), and rebuilding the slug
  // from the new title broke every link already shared or indexed for it.
  if (existing?.slug) eventData.slug = existing.slug
  // Keep a real photo we found for the show (fill-event-photos, 18 Dec 2026) when Ticketmaster only has its generic
  // category picture ('/dam/c/') for it.
  if (existing?.image_url && isStockTmImage(eventData.image_url) && !isStockTmImage(existing.image_url)) eventData.image_url = existing.image_url

  // A resolved doors + start (facts check, timeResolve.ts) is not undone by Ticketmaster re-sending its one time.
  { const kept = keepResolvedTimes(existing, eventData); eventData.start_date = kept.start_date; eventData.doors_time = kept.doors_time }

  // A show a person has recorded as cancelled stays cancelled, whatever one of Ticketmaster's listings still says.
  { const kept = keepPersonsWord(existing, { status: eventData.status, details: eventData.details as object | null }); eventData.status = kept.status; eventData.details = kept.details as typeof eventData.details }

  // Brand-new event: skip extra time slots of the same title at the same venue
  // on the same day (timed-entry attractions list dozens per day).
  if (!existing && await exceedsTimeSlotCap(db, eventCache, venueId, tmEvent.name, startDate)) {
    return 'skipped'
  }

  const unchanged = existing &&
    existing.title === eventData.title &&
    existing.slug === eventData.slug &&
    existing.category === eventData.category &&
    existing.venue_id === eventData.venue_id &&
    sameInstant(existing.start_date, eventData.start_date) &&
    sameInstant(existing.onsale_date, eventData.onsale_date) &&
    sameInstant(existing.public_onsale_start, eventData.public_onsale_start) &&
    sameInstant(existing.public_onsale_end, eventData.public_onsale_end) &&
    sameInstant(existing.presale_start, eventData.presale_start) &&
    sameInstant(existing.presale_end, eventData.presale_end) &&
    existing.presale_name === eventData.presale_name &&
    existing.image_url === eventData.image_url &&
    existing.description === eventData.description &&
    existing.price_from === eventData.price_from &&
    existing.price_to === eventData.price_to &&
    existing.currency === eventData.currency &&
    existing.tickets_url === eventData.tickets_url &&
    existing.status === eventData.status &&
    existing.ticketmaster_id === eventData.ticketmaster_id &&
    sameInstant(existing.doors_time, eventData.doors_time) &&
    detailsKey(existing.details) === detailsKey(eventData.details)

  if (unchanged && existing && touchIds) {
    // Caller batches the freshness update (one query per page instead of one per event).
    touchIds.push(existing.id)
    return 'skipped'
  }

  if (unchanged && existing) {
    // Keep the freshness signal current without rewriting the full event row,
    // artist links, or manually curated fields such as is_featured.
    const { error: touchError } = await db
      .from('events')
      .update({ last_synced_at: eventData.last_synced_at })
      .eq('id', existing.id)
    if (touchError) {
      console.error(`[event] freshness update failed for "${tmEvent.name}" (${tmEvent.id}): ${touchError.message}`)
      return 'error'
    }
    return 'skipped'
  }

  const { data, error } = await db
    .from('events')
    .upsert(eventData, { onConflict: 'ticketmaster_id' })
    .select('id')
    .single()

  if (error) {
    console.error(`[event] upsert failed for "${tmEvent.name}" (${tmEvent.id}): ${error.message}`)
    return 'error'
  }

  if (data?.id) {
    await upsertEventArtists(db, data.id, tmEvent._embedded?.attractions, artistCache)
  }

  eventCache.set(tmEvent.id, { ...eventData, id: data?.id ?? existing?.id ?? '' } as ExistingEventSnapshot)

  return 'inserted'
}

// Resolves venue + upserts one event, isolating failures to that single event
// so one bad row never takes down a whole page's batch. Multiple of these run
// concurrently (see EVENT_CONCURRENCY below) instead of one at a time — this is
// what turns thousands of sequential awaited DB round-trips (the actual cause
// of the 5-minute Vercel function timeout) into a small number of concurrent
// batches per page.
export async function processEvent(
  db: DbClient,
  tmEvent: TMEvent,
  upsertCategory: EventCategory,
  venueCache: Map<string, string>,
  artistCache: Map<string, string>,
  eventCache: Map<string, ExistingEventSnapshot | null>,
  touchIds?: string[],
): Promise<UpsertResult | 'no-venue'> {
  const tmVenue = tmEvent._embedded?.venues?.[0]
  if (!tmVenue) return 'no-venue'

  const venueId = await upsertVenue(db, tmVenue, venueCache)
  if (!venueId) return 'error'

  return upsertEvent(db, tmEvent, venueId, upsertCategory, artistCache, eventCache, touchIds)
}

export interface TargetedTicketmasterResult {
  keyword: string
  city: string | null
  from: string
  to: string
  fetched: number
  inserted: number
  skipped: number
  errors: number
}

/** Import a narrow Ticketmaster search immediately, without waiting for the city queue. */
export async function syncTicketmasterTargeted(input: {
  keyword: string
  city?: string
  from: string
  to: string
}): Promise<TargetedTicketmasterResult> {
  const db = createAdminClient()
  const venueCache = new Map<string, string>()
  const artistCache = new Map<string, string>()
  const eventCache = new Map<string, ExistingEventSnapshot | null>()
  const start = `${input.from}T00:00:00Z`
  const end = `${input.to}T23:59:59Z`
  let fetched = 0
  let inserted = 0
  let skipped = 0
  let errors = 0

  for (const { classificationName, dbCategory } of SEGMENT_QUERIES) {
    let totalPages = 1
    for (let page = 0; page < totalPages; page++) {
      const result = await fetchTMPage(classificationName, page, start, end, input.city, input.keyword)
      totalPages = Math.min(result.totalPages || 1, 6)
      fetched += result.events.length
      for (const event of result.events) {
        const outcome = await processEvent(db, event, dbCategory, venueCache, artistCache, eventCache)
        if (outcome === 'inserted' || outcome === 'updated') inserted++
        else if (outcome === 'skipped' || outcome === 'no-venue') skipped++
        else errors++
      }
      if (!result.events.length) break
      if (page + 1 < totalPages) await sleep(RATE_LIMIT_MS)
    }
  }

  return { keyword: input.keyword, city: input.city || null, from: input.from, to: input.to, fetched, inserted, skipped, errors }
}

export async function syncTicketmasterCityWindow(input: {
  city: string
  from: string
  to: string
}): Promise<Omit<TargetedTicketmasterResult, 'keyword'> & { keyword: null }> {
  const db = createAdminClient()
  const venueCache = new Map<string, string>()
  const artistCache = new Map<string, string>()
  const eventCache = new Map<string, ExistingEventSnapshot | null>()
  const start = `${input.from}T00:00:00Z`
  const end = `${input.to}T23:59:59Z`
  let fetched = 0
  let inserted = 0
  let skipped = 0
  let errors = 0

  for (const { classificationName, dbCategory } of SEGMENT_QUERIES) {
    let totalPages = 1
    for (let page = 0; page < totalPages; page++) {
      const result = await fetchTMPage(classificationName, page, start, end, input.city)
      totalPages = Math.min(result.totalPages || 1, 6)
      fetched += result.events.length
      for (const event of result.events) {
        const outcome = await processEvent(db, event, dbCategory, venueCache, artistCache, eventCache)
        if (outcome === 'inserted' || outcome === 'updated') inserted++
        else if (outcome === 'skipped' || outcome === 'no-venue') skipped++
        else errors++
      }
      if (!result.events.length) break
      if (page + 1 < totalPages) await sleep(RATE_LIMIT_MS)
    }
  }

  return { keyword: null, city: input.city, from: input.from, to: input.to, fetched, inserted, skipped, errors }
}

// ── Whole-tour completion ────────────────────────────────────────────────────
// The date-band passes find a show when ONE of its dates falls in the window
// being walked, so a newly announced tour can arrive with only some of its UK
// dates (the rest sit in other bands, or sell from different dates). Asking TM
// for every UK event of a specific attraction (exact id, so no keyword noise)
// fills the tour in. Time-boxed: stops cleanly when `deadlineMs` (epoch ms)
// passes, and reports how many attractions it got through.
export interface AttractionSyncResult {
  attractions: number
  completed: number
  fetched: number
  inserted: number
  errors: number
  stoppedEarly: boolean
}

export async function syncTicketmasterAttractions(
  attractionIds: string[],
  opts?: { deadlineMs?: number },
): Promise<AttractionSyncResult> {
  const db = createAdminClient()
  const venueCache = new Map<string, string>()
  const artistCache = new Map<string, string>()
  const eventCache = new Map<string, ExistingEventSnapshot | null>()
  const out: AttractionSyncResult = { attractions: attractionIds.length, completed: 0, fetched: 0, inserted: 0, errors: 0, stoppedEarly: false }

  for (const attractionId of attractionIds) {
    if (opts?.deadlineMs && Date.now() > opts.deadlineMs) { out.stoppedEarly = true; break }
    let totalPages = 1
    for (let page = 0; page < totalPages; page++) {
      const url = new URL(`${TM_BASE}/events.json`)
      url.searchParams.set('apikey',      process.env.TICKETMASTER_API_KEY!)
      url.searchParams.set('countryCode', 'GB')
      url.searchParams.set('attractionId', attractionId)
      url.searchParams.set('size',        '200')
      url.searchParams.set('page',        String(page))
      url.searchParams.set('locale',      'en-us')
      url.searchParams.set('sort',        'date,asc')
      const result = await fetchWithRetry(url, `attraction ${attractionId} page ${page}`)
      if (result.status !== 'ok') { out.errors++; break }
      totalPages = Math.min(result.totalPages || 1, 6)
      out.fetched += result.events.length
      for (let i = 0; i < result.events.length; i += EVENT_CONCURRENCY) {
        const chunk = result.events.slice(i, i + EVENT_CONCURRENCY)
        const outcomes = await Promise.all(
          chunk.map(ev => processEvent(db, ev, mapCategory(ev, 'concert'), venueCache, artistCache, eventCache)),
        )
        for (const o of outcomes) {
          if (o === 'inserted') out.inserted++
          else if (o === 'error') out.errors++
        }
      }
      if (!result.events.length) break
      if (page + 1 < totalPages) await sleep(RATE_LIMIT_MS)
    }
    out.completed++
    await sleep(RATE_LIMIT_MS)
  }
  return out
}

export const EVENT_CONCURRENCY = 8   // events processed in parallel per TM API page (was 20: each event makes ~5 database calls, so 20 at once
                                    // exhausted the database pool at 02:15 UTC on 23 Dec: 33 x 503 + 11 x 522 for everyone, site pages included)
const SEGMENT_BUDGET_MS = 120_000  // worst-case time for one on-sale (category, band) segment

// ── On-sale-soon fetch ───────────────────────────────────────────────────────
// Fetches one page of UK events whose public-sale period STARTS within the
// given date range, filtered to a single classification. Paginated via the
// same pattern as fetchTMPage so the caller can walk all pages.

async function fetchOnSaleSoonPage(
  startDT: string,
  endDT: string,
  classificationName: string,
  page: number,
  eventStartDT: string,   // lower bound on event show date (required for banding)
  eventEndDT: string,     // upper bound on event show date (keeps each band < 1200 events)
): Promise<FetchResult> {
  const url = new URL(`${TM_BASE}/events.json`)
  url.searchParams.set('apikey',              process.env.TICKETMASTER_API_KEY!)
  url.searchParams.set('countryCode',         'GB')
  url.searchParams.set('onsaleStartDateTime', startDT)
  url.searchParams.set('onsaleEndDateTime',   endDT)
  url.searchParams.set('classificationName',  classificationName)
  url.searchParams.set('size',               '200')
  url.searchParams.set('page',               String(page))
  url.searchParams.set('locale',             'en-us')
  url.searchParams.set('sort',               'date,asc')
  url.searchParams.set('startDateTime',       eventStartDT)
  url.searchParams.set('endDateTime',         eventEndDT)

  return fetchWithRetry(url, `on-sale-soon "${classificationName}" page ${page}`)
}

// ── Public sync result type ──────────────────────────────────────────────────

export interface SyncResult {
  city:           string | null
  nextCity:       string | null
  dateRange:      string | null
  nextDateRange:  string | null
  total:          number
  inserted:       number
  skipped:        number
  errors:         number
  byCategory:     Record<string, number>
  durationMs:     number
  flagsUpdated:   boolean
  rateLimited:    number   // count of classification/band segments that hit a
                            // 429 even after retry — the smoking gun for "TM
                            // quota exhausted mid-sync" as opposed to a
                            // genuine "no matching events" result
}

// Best-effort log of one classification (or classification+band) segment's
// outcome, reusing the existing sync_log table (its columns predate this
// classification/band-based sync design, hence the slightly generic names —
// `city` holds the segment label, not an actual city). Never throws: a
// logging failure must not take down the sync itself.
async function logSegment(
  db: DbClient,
  segment: {
    label:        string   // e.g. "music" or "music:+21d–+42d"
    startedAt:    string
    eventsFound:  number
    status:       'ok' | 'rate_limited' | 'error'
    error?:       string
  },
): Promise<void> {
  try {
    await db.from('sync_log').insert({
      city:          segment.label,
      started_at:    segment.startedAt,
      completed_at:  new Date().toISOString(),
      events_synced: segment.eventsFound,
      status:        segment.status,
      error:         segment.error ?? null,
    })
  } catch (err) {
    console.error(`[TM] sync_log write failed for "${segment.label}" (non-fatal):`, err)
  }
}

// Best-effort sync_state update (single row, id=1) — never throws.
async function updateSyncState(
  db: DbClient,
  fields: Record<string, unknown>,
): Promise<void> {
  try {
    await db.from('sync_state').update(fields).eq('id', 1)
  } catch (err) {
    console.error('[TM] sync_state update failed (non-fatal):', err)
  }
}

// Reduces a run of FetchResults (one per page within a segment) down to the
// single worst status seen, so a segment that succeeded on pages 1-2 but got
// rate-limited on page 3 is correctly logged as 'rate_limited', not 'ok'.
function worstStatus(results: FetchResult[]): { status: 'ok' | 'rate_limited' | 'error'; detail?: string } {
  const rateLimited = results.find(r => r.status === 'rate_limited')
  if (rateLimited) return { status: 'rate_limited', detail: rateLimited.detail }
  const errored = results.find(r => r.status !== 'ok')
  if (errored) return { status: 'error', detail: errored.detail }
  return { status: 'ok' }
}

// ── Main entry point ─────────────────────────────────────────────────────────

export async function syncTicketmasterEvents(
  opts?: { startDateTime?: string; pass?: 'main' | 'onsale' | 'both'; bandIndex?: number; deadlineMs?: number },
): Promise<SyncResult> {
  const t0 = Date.now()
  const db = createAdminClient()
  const pass = opts?.pass ?? 'both'

  let importedCity: string | null = null
  let nextCity: string | null = null
  let dateRange: string | null = null
  let nextDateRange: string | null = null

  await updateSyncState(db, { status: 'running', last_started_at: new Date().toISOString() })
  const venueCache = new Map<string, string>()
  const artistCache = new Map<string, string>()
  const eventCache = new Map<string, ExistingEventSnapshot | null>()

  let total = 0, inserted = 0, skipped = 0, errors = 0, rateLimited = 0
  let onSaleStoppedEarly = false
  const byCategory: Record<string, number> = {}

  if (pass !== 'onsale') {
  // Process one bounded date window for one city per run. Ticketmaster caps a
  // query at six pages, so a broad 24-month request can silently omit events.
  // The city and band cursors let repeated runs cover every 90-day window
  // across the full 24-month horizon before moving to the next city.
  const { data: state } = await (db.from('sync_state').select('current_city_index, current_band_index').eq('id', 1).maybeSingle() as unknown as Promise<{ data: { current_city_index: number | null; current_band_index: number | null } | null }>)
  const cityIndex = Math.max(0, Math.min(state?.current_city_index ?? 0, CITIES.length - 1))
  const bandIndex = Math.max(0, state?.current_band_index ?? 0)
  importedCity = CITIES[cityIndex].name

  const now = new Date()
  const horizon = new Date(now)
  horizon.setMonth(horizon.getMonth() + EVENT_HORIZON_MONTHS)
  const horizonDays = Math.ceil((horizon.getTime() - now.getTime()) / 86400000)
  const bandCount = Math.ceil(horizonDays / EVENT_BAND_DAYS)
  const safeBandIndex = Math.min(bandIndex, bandCount - 1)
  const bandStart = opts?.startDateTime ? new Date(opts.startDateTime) : new Date(now.getTime() + safeBandIndex * EVENT_BAND_DAYS * 86400000)
  const bandEnd = new Date(Math.min(bandStart.getTime() + EVENT_BAND_DAYS * 86400000, horizon.getTime()))
  const fmt = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z')
  const bandLabel = `${importedCity}:${bandStart.toISOString().slice(0, 10)}–${bandEnd.toISOString().slice(0, 10)}`
  const isLastBand = safeBandIndex >= bandCount - 1
  const nextCityIndex = isLastBand ? (cityIndex + 1) % CITIES.length : cityIndex
  const nextBandIndex = isLastBand ? 0 : safeBandIndex + 1
  nextCity = CITIES[nextCityIndex]?.name ?? null
  dateRange = `${bandStart.toISOString().slice(0, 10)}–${bandEnd.toISOString().slice(0, 10)}`
  nextDateRange = isLastBand ? `${nextCity} starting again` : `next 90-day window (${nextBandIndex + 1}/${bandCount})`
  await updateSyncState(db, { status: 'running', last_started_at: new Date().toISOString() })

  for (const { classificationName, dbCategory } of SEGMENT_QUERIES) {
    console.log(`\n[TM] ── Fetching "${classificationName}" for ${bandLabel} ──`)
    const segmentStarted = new Date().toISOString()
    const segmentResults: FetchResult[] = []
    let segmentEventsFound = 0

    let totalPages = 1
    for (let page = 0; page < totalPages; page++) {
      const result = await fetchTMPage(classificationName, page, fmt(bandStart), fmt(bandEnd), importedCity)
      segmentResults.push(result)
      totalPages = Math.min(result.totalPages || 1, 6)  // TM API hard-caps at page 5 (0-indexed)
      console.log(`[TM]    page ${page}/${totalPages - 1}: ${result.events.length} events (${result.status})`)

      if (!result.events.length) break
      segmentEventsFound += result.events.length

      total += result.events.length
      for (let i = 0; i < result.events.length; i += EVENT_CONCURRENCY) {
        const chunk = result.events.slice(i, i + EVENT_CONCURRENCY)
        const outcomes = await Promise.all(
          chunk.map(ev => processEvent(db, ev, dbCategory, venueCache, artistCache, eventCache))
        )
        for (const outcome of outcomes) {
          if (outcome === 'inserted') {
            inserted++
            byCategory[dbCategory] = (byCategory[dbCategory] ?? 0) + 1
          } else if (outcome === 'skipped' || outcome === 'no-venue') {
            skipped++
          } else if (outcome === 'error') {
            errors++
          }
        }
      }

      if (page + 1 < totalPages) await sleep(RATE_LIMIT_MS)
    }

    const segmentOutcome = worstStatus(segmentResults)
    if (segmentOutcome.status === 'rate_limited') rateLimited++
    await logSegment(db, {
      label:       `${classificationName}:${bandLabel}`,
      startedAt:   segmentStarted,
      eventsFound: segmentEventsFound,
      status:      segmentOutcome.status,
      error:       segmentOutcome.detail,
    })

    await sleep(RATE_LIMIT_MS)
  }

  await updateSyncState(db, { status: 'idle', current_city_index: nextCityIndex, current_band_index: nextBandIndex, last_completed_at: new Date().toISOString() })
  }

  // ── On-sale-soon pass ──────────────────────────────────────────────────────
  // Uses 3-week (21-day) show-date bands with both startDateTime and endDateTime
  // so each band stays under TM's 1200-event / 6-page hard cap. Without the
  // endDateTime bound, a single classification can return 6000+ events in one
  // band, burying far-future events past page 6. 18 bands × 21 days ≈ 12.5 months.
  if (pass !== 'main') {
  await sleep(RATE_LIMIT_MS)
  const onSaleNow     = new Date()
  const onSaleStart   = new Date(onSaleNow.getTime() - 3  * 24 * 60 * 60 * 1000)  // 3 days back
  const onSaleEnd     = new Date(onSaleNow.getTime() + 14 * 24 * 60 * 60 * 1000)  // 14 days ahead
  const onSaleStartDT = onSaleStart.toISOString().replace(/\.\d{3}Z$/, 'Z')
  const onSaleEndDT   = onSaleEnd.toISOString().replace(/\.\d{3}Z$/, 'Z')

  const BAND_DAYS = 21
  const BAND_COUNT = 18  // 18 × 21 days ≈ 12.5 months
  const fmt = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z')
  const bands = Array.from({ length: BAND_COUNT }, (_, i) => ({
    label: `+${i * BAND_DAYS}d–+${(i + 1) * BAND_DAYS}d`,
    start: fmt(new Date(onSaleNow.getTime() + i       * BAND_DAYS * 86400000)),
    end:   fmt(new Date(onSaleNow.getTime() + (i + 1) * BAND_DAYS * 86400000)),
  }))

  console.log(`\n[TM] ── On-sale-soon pass (${onSaleStartDT} → ${onSaleEndDT}) ──`)

  // Band-major (nearest dates first, every category within a band) rather than
  // category-major: one category's 18 bands used to use up the whole time budget,
  // so theatre/sports/family/comedy never ran and the closing flag calculation
  // below was never reached when the function was killed at the time limit.
  // Each (category, band) can take 80-115s, so we stop starting new ones once
  // there is no longer room for another and still finish cleanly.
  onSaleLoop:
  for (const { label, start, end } of bands) {
    for (const { classificationName, dbCategory } of SEGMENT_QUERIES) {
      if (opts?.deadlineMs && Date.now() + SEGMENT_BUDGET_MS > opts.deadlineMs) {
        onSaleStoppedEarly = true
        console.log(`[TM] ── Stopping on-sale pass early to stay inside the time limit (next: "${classificationName}" ${label}) ──`)
        break onSaleLoop
      }
      console.log(`[TM]    "${classificationName}" ${label}`)
      const segmentStarted = new Date().toISOString()
      const segmentResults: FetchResult[] = []
      let segmentEventsFound = 0

      let osTotal = 1
      for (let page = 0; page < osTotal; page++) {
        const result = await fetchOnSaleSoonPage(onSaleStartDT, onSaleEndDT, classificationName, page, start, end)
        segmentResults.push(result)
        osTotal = Math.min(result.totalPages || 1, 6)  // TM API hard-caps at page 5 (0-indexed)
        console.log(`[TM]      page ${page}/${osTotal - 1}: ${result.events.length} events (${result.status})`)
        if (!result.events.length) break
        segmentEventsFound += result.events.length

        total += result.events.length
        for (let i = 0; i < result.events.length; i += EVENT_CONCURRENCY) {
          const chunk = result.events.slice(i, i + EVENT_CONCURRENCY)
          const outcomes = await Promise.all(
            chunk.map(ev => {
              const category = mapCategory(ev, dbCategory)
              return processEvent(db, ev, category, venueCache, artistCache, eventCache).then(outcome => ({ outcome, category }))
            })
          )
          for (const { outcome, category } of outcomes) {
            if (outcome === 'inserted') {
              inserted++
              byCategory[category] = (byCategory[category] ?? 0) + 1
            } else if (outcome === 'skipped' || outcome === 'no-venue') {
              skipped++
            } else if (outcome === 'error') {
              errors++
            }
          }
        }

        if (page + 1 < osTotal) await sleep(RATE_LIMIT_MS)
      }

      const segmentOutcome = worstStatus(segmentResults)
      if (segmentOutcome.status === 'rate_limited') rateLimited++
      await logSegment(db, {
        label:       `${classificationName}:${label}`,
        startedAt:   segmentStarted,
        eventsFound: segmentEventsFound,
        status:      segmentOutcome.status,
        error:       segmentOutcome.detail,
      })

      await sleep(RATE_LIMIT_MS)
    }
  }
  }

  // ── Flag calculation pass ─────────────────────────────────────────────────
  // Reset all boolean flags to false, then re-set based on current date.
  // Running this after every sync ensures stale flags are never left behind.
  console.log('\n[TM] ── Calculating event flags ──')
  let flagsUpdated = false
  try {
    const { error: flagErr } = await (db as unknown as { rpc: (fn: string) => Promise<{ error: unknown }> })
      .rpc('calculate_event_flags')
    if (flagErr) {
      console.error('[TM] Flag calculation failed (migration_014 may not be applied yet):', flagErr)
    } else {
      flagsUpdated = true
      console.log('[TM] Event flags updated successfully')
    }
  } catch (err) {
    console.error('[TM] Flag calculation threw:', err)
  }

  const durationMs = Date.now() - t0
  console.log(`\n[TM] ── Sync complete in ${(durationMs / 1000).toFixed(1)}s ──`)
  console.log(`[TM]    total=${total} inserted=${inserted} skipped=${skipped} errors=${errors} rateLimited=${rateLimited}`)
  console.log(`[TM]    by category:`, byCategory)
  console.log(`[TM]    flags updated: ${flagsUpdated}`)
  if (onSaleStoppedEarly) console.log('[TM]    on-sale pass stopped early (time budget); later bands were not reached this run (nearest dates are always done first)')
  if (rateLimited > 0) {
    console.error(`[TM]    ⚠ ${rateLimited} segment(s) hit Ticketmaster's rate limit even after retrying — some events were very likely missed this run. Check the sync_log table for status='rate_limited' rows.`)
  }

  await updateSyncState(db, {
    status:              rateLimited > 0 ? 'completed_with_rate_limits' : 'idle',
    last_completed_at:   new Date().toISOString(),
    total_events_synced: total,
  })

  return { city: importedCity, nextCity, dateRange, nextDateRange, total, inserted, skipped, errors, byCategory, durationMs, flagsUpdated, rateLimited }
}
