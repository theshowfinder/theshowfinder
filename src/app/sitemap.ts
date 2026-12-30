import { GUIDES } from '@/lib/guides'
import { eventPageIndexable, storyWorthIndexing, venueHasFacts, venueWorthIndexing, type EventValueInput } from '@/lib/pageValue'
import { withDbRetry, DbUnavailableError } from '@/lib/dbResult'
import { fetchAllPages } from '@/lib/pagedFetch'
import { doorsTimeOf } from '@/lib/doorsTime'
import { hiddenTwinId, openListing, type ListingRow } from '@/lib/listingTarget'
import { isListingAddon } from '@/lib/listingAddons'
import { artistPhotoUrl } from '@/lib/eventImages'
import { criticalRead } from '@/lib/criticalRead'
import { fetchHighDemandEvents, HOT_TICKETS_MIN_INDEXABLE } from '@/lib/highDemand'
import { stationsNearVenue } from '@/lib/venueStations'
import { organiserSlugsWithEvents } from '@/lib/organiserGroup'
import { CITY_TYPES, MIN_INDEXABLE, cityTypeUrl } from '@/lib/cityTypeSeo'
import { SEASONS, seasonWindow, matchesSeason } from '@/lib/citySeasonSeo'
import { upcomingMonths, monthWindow } from '@/lib/cityMonthSeo'
import { CITY_GENRES, genreForArtistGenre } from '@/lib/cityGenreSeo'
import { SELL_PAGES } from '@/lib/sellTicketsPages'
import type { MetadataRoute } from 'next'
import { createPublicClient } from '@/lib/supabase/public'
import { getArtistSeoAlias, getEventSeoAlias } from '@/lib/seoAliases'
import { CITIES } from '@/lib/cities'
import { loadWestEndShows } from '@/lib/showPool'
import { LIVE_EVENT_STATUSES } from '@/lib/eventPools'
import { shouldIndexArtistPage, shouldListArtistInSitemap } from '@/lib/artistEvents'
import { earlierPerformanceCounts } from '@/lib/repeatPerformances'

// Regenerated at most hourly (the sitemap was dynamic before; once public pages
// stopped using cookies it became a static file frozen at build time).
export const revalidate = 86400

export const maxDuration = 60

const BASE = 'https://www.theshowfinder.com'

// Supabase's PostgREST layer caps any single request at 1000 rows
// regardless of the .limit() passed in the query — the previous version of
// this file asked for up to 5000/2000/1000 rows per table but silently
// only ever got the first 1000 back every time. With 25,000+ upcoming
// events and 4,000+ artists, that meant well over half the site's pages
// were never in the sitemap at all. The three fetchAll* helpers below page
// through in parallel batches of 1000 instead, so every row makes it in
// regardless of table size — nothing here needs raising a Supabase project
// setting to fix, it's all done from the query side.
const PAGE_SIZE = 1000

type VenueRow       = { id: string; slug: string; city: string | null; address: string | null; postcode: string | null; website: string | null; capacity: number | null; lat: number | null; lng: number | null; duplicate_of: string | null }
type ArtistRow      = { id: string; slug: string; name: string | null; is_featured: boolean | null; image_url: string | null }
type SlugUpdatedRow = { id: string; slug: string; title: string; status: string; created_at: string; page_changed_at: string | null; venue_id: string | null; start_date: string; category: string; source: string | null; event_artists?: Array<{ artist_id: string; is_headliner: boolean | null; order: number | null; artists: { genre: string | null } | null }> | null; age?: string | null } & EventValueInput
type DbClient       = ReturnType<typeof createPublicClient>

// Reliability (ChatGPT code review, 21 Dec 2026): every query below is retried and THROWS if the database still
// fails (src/lib/dbResult.ts). It used to swallow errors, so one failed page of 1,000 events quietly vanished from the
// sitemap. Throwing during the daily regeneration keeps the last good sitemap served; at build time it fails the
// deploy, which leaves the previous deployment live.

type NewsRow = { slug: string; published_at: string | null; is_headline: boolean | null; event_ids: string[] | null }

// Published news stories from the last year (tour announcements): Bing flagged them as missing (Nov 2026).
// Headline stories only (the others are never indexed, pageValue.ts), in pages: a single request returns at most 1,000 rows
// whatever limit it asks for, and with 898 stories on 29 Dec 2026 the older headline stories were days from dropping out.
async function fetchNewsStories(supabase: DbClient): Promise<NewsRow[]> {
  const since = new Date(Date.now() - 365 * 86_400_000).toISOString()
  return everyRow<NewsRow>('news', (from, to) => supabase.from('news_stories').select('slug, published_at, is_headline, event_ids').eq('status', 'published').eq('is_headline', true)
    .gte('published_at', since).order('published_at', { ascending: false }).order('slug').range(from, to))
}

type Counted = { count: number | null; error: { code?: string; message?: string } | null }
async function countRows(run: () => PromiseLike<Counted>, label: string): Promise<number> {
  const { count } = await withDbRetry(run, label)
  if (count == null) throw new DbUnavailableError(label, 'no count came back')
  return count
}

/** All rows of a small list, page after page; any failure throws. */
function everyRow<T>(label: string, page: (from: number, to: number) => PromiseLike<unknown>): Promise<T[]> {
  return fetchAllPages<T>((from, to) => withDbRetry(() => page(from, to) as PromiseLike<{ data: T[] | null; error: { message: string } | null }>, `sitemap ${label} from ${from}`))
}

/**
 * The rows read must match what the database says it holds. Rows can come and go while the list is read, so a small
 * difference is normal; anything more means part of the site would silently leave the sitemap, so the last good one stays.
 */
export function assertComplete(label: string, expected: number, actual: number): void {
  if (expected - actual > Math.max(20, expected * 0.01)) throw new DbUnavailableError(`sitemap ${label}`, `read ${actual} of ${expected} rows`)
}

const EVENT_COLUMNS = 'id, slug, title, status, created_at, page_changed_at, venue_id, start_date, category, source, tickets_url, see_tickets_affiliate_url, gigsberg_affiliate_url, stubhub_url, ttd_url, own_ticket_url, price_from, resale_from, stubhub_from, doors_time, support:details->support, age:details->>age, event_artists(artist_id, is_headliner, order, artists(genre))'

async function fetchEventsBetween(supabase: DbClient, fromISO: string, toISO: string | null, label: string): Promise<SlugUpdatedRow[]> {
  const rows: SlugUpdatedRow[] = []
  let lastId: string | null = null
  for (let page = 1; page <= 100; page++) {
    const after: string | null = lastId
    const { data } = await withDbRetry(() => {
      let q = supabase
        .from('events')
        .select(EVENT_COLUMNS)
        .gte('start_date', fromISO)
        // A listing folded into another (duplicate, multi-day) redirects there: not sitemap material.
        .is('merged_into', null)
        // Cancelled / postponed shows are not sitemap material.
        .in('status', LIVE_EVENT_STATUSES)
        .order('id')
        .limit(PAGE_SIZE)
      if (toISO) q = q.lt('start_date', toISO)
      if (after) q = q.gt('id', after)
      return q
    }, `sitemap events ${label} page ${page}`) as unknown as { data: SlugUpdatedRow[] | null }
    const batch = data ?? []
    rows.push(...batch)
    if (batch.length < PAGE_SIZE) return rows
    lastId = batch[batch.length - 1].id
  }
  throw new DbUnavailableError(`sitemap events ${label}`, 'more than 100 pages')
}

async function fetchAllEvents(supabase: DbClient, nowISO: string): Promise<SlugUpdatedRow[]> {
  // About 48,000 upcoming events. Keyset pages of 1,000 by id (no deep OFFSET), in seven date bands read side by side,
  // each band one page after another. The first reliable version (21 Dec 2026) fired all ~49 OFFSET pages at once; the
  // database cancelled page 41 for a statement timeout and the build stopped, which also shows what the old
  // error-swallowing code had been doing: quietly leaving those events out of the sitemap. A page takes about 1s.
  const now = Date.parse(nowISO)
  const at = (days: number) => new Date(now + days * 86_400_000).toISOString()
  // Seven bands of roughly 5,000-8,000 events (21 Dec 2026): about 8 pages each, so the sitemap builds in ~10s.
  const cuts = [0, 30, 60, 90, 135, 180, 300]
  const bands: Array<[string, string | null]> = cuts.map((d, i) => [d === 0 ? nowISO : at(d), i + 1 < cuts.length ? at(cuts[i + 1]) : null])
  const [expected, ...parts] = await Promise.all([
    countRows(() => supabase.from('events').select('id', { count: 'exact', head: true }).gte('start_date', nowISO).is('merged_into', null).in('status', LIVE_EVENT_STATUSES), 'sitemap event count'),
    ...bands.map(([from, to], i) => fetchEventsBetween(supabase, from, to, `band ${i + 1}`)),
  ])
  const rows = parts.flat()
  assertComplete('events', expected, rows.length)
  return rows.sort((a, b) => a.start_date.localeCompare(b.start_date) || a.id.localeCompare(b.id))
}

interface Folding {
  /** Copies that listings leave out: grouped under another listing, or hidden by the listing check. */
  unlisted: Set<string>
  /** Grouped copies and the listing they are grouped under. */
  canonicalOf: Map<string, string>
  hides: Map<string, string | null>
  /** Upcoming copies merged into another listing. */
  merged: ListingRow[]
}

// Every way one listing can stand for another (src/lib/listingTarget.ts). Any failure throws: this used to carry on
// without the list, which put every duplicate, hidden (404) and noindex copy into the sitemap at once.
async function fetchFolding(supabase: DbClient, nowISO: string): Promise<Folding> {
  const [grouped, hidden, merged] = await Promise.all([
    everyRow<{ id: string; canonical_id: string }>('grouped copies', (from, to) => supabase.from('event_canonical_map').select('id, canonical_id').eq('is_canonical', false).order('id').range(from, to)),
    everyRow<{ event_id: string; reason: string | null }>('hidden copies', (from, to) => supabase.from('listing_hides').select('event_id, reason').order('event_id').range(from, to)),
    everyRow<Omit<ListingRow, 'hidden' | 'twin'>>('merged copies', (from, to) => supabase.from('events').select('id, slug, title, status, start_date, merged_into').not('merged_into', 'is', null).gte('start_date', nowISO).in('status', LIVE_EVENT_STATUSES).order('id').range(from, to)),
  ])
  const hides = new Map(hidden.map(h => [h.event_id, h.reason]))
  return {
    unlisted: new Set([...grouped.map(g => g.id), ...hides.keys()]),
    canonicalOf: new Map(grouped.map(g => [g.id, g.canonical_id])),
    hides,
    merged: merged.map(m => ({ ...m, hidden: hides.has(m.id), twin: hiddenTwinId(hides.get(m.id)) })),
  }
}

// Doors times given only in the listing text, by event id. The page reads them there (doorsTime.ts) and they count
// towards whether it is indexed; without them the sitemap left out pages the site asks Google to index (30 Dec 2026).
// Only the few hundred rows that mention doors, not the text of all 47,000.
async function fetchDoorsFromText(supabase: DbClient, nowISO: string): Promise<Map<string, string>> {
  const rows = await everyRow<{ id: string; start_date: string; description: string | null; details: unknown }>('doors times', (from, to) => supabase.from('events').select('id, start_date, description, details')
    .is('doors_time', null).gte('start_date', nowISO).in('status', LIVE_EVENT_STATUSES)
    .or('description.ilike.*door*,details->>accessibility.ilike.*door*,details->>ticketLimit.ilike.*door*').order('id').range(from, to))
  return new Map(rows.flatMap(r => { const t = doorsTimeOf(r); return t ? [[r.id, t] as const] : [] }))
}

/** Rows by id, a hundred at a time. */
async function fetchByIds<T>(ids: string[], label: string, run: (ids: string[]) => PromiseLike<unknown>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await withDbRetry(() => run(ids.slice(i, i + 100)) as PromiseLike<{ data: T[] | null; error: { message: string } | null }>, `sitemap ${label}`)
    out.push(...(data ?? []))
  }
  return out
}

async function fetchAllVenues(supabase: DbClient): Promise<VenueRow[]> {
  const total = await countRows(() => supabase
    .from('venues')
    .select('*', { count: 'exact', head: true })
    .not('slug', 'is', null), 'sitemap venue count')
  if (total === 0) return []

  const pageCount = Math.ceil(total / PAGE_SIZE)
  const pages = await Promise.all(
    Array.from({ length: pageCount }, (_, i) => {
      const from = i * PAGE_SIZE
      return withDbRetry(() => supabase
        .from('venues')
        .select('id, slug, city, address, postcode, website, capacity, lat, lng, duplicate_of:details->>duplicate_of')
        .not('slug', 'is', null)
        .order('id')
        .range(from, from + PAGE_SIZE - 1), `sitemap venues page ${i + 1}`) as unknown as Promise<{ data: VenueRow[] | null }>
    }),
  )
  const rows = pages.flatMap(p => p.data ?? [])
  assertComplete('venues', total, rows.length)
  return rows
}

async function fetchAllArtists(supabase: DbClient): Promise<ArtistRow[]> {
  const total = await countRows(() => supabase.from('artists').select('*', { count: 'exact', head: true }).is('merged_into', null), 'sitemap artist count')
  if (total === 0) return []

  const pageCount = Math.ceil(total / PAGE_SIZE)
  const pages = await Promise.all(
    Array.from({ length: pageCount }, (_, i) => {
      const from = i * PAGE_SIZE
      return withDbRetry(() => supabase
        .from('artists')
        .select('id, slug, name, is_featured, image_url')
        .is('merged_into', null)   // a merged duplicate's page redirects to the one kept
        .order('id')
        .range(from, from + PAGE_SIZE - 1), `sitemap artists page ${i + 1}`) as unknown as Promise<{ data: ArtistRow[] | null }>
    }),
  )
  const rows = pages.flatMap(p => p.data ?? [])
  assertComplete('artists', total, rows.length)
  return rows
}

// Artists with hand-curated tour dates still to come: their page is indexed on those alone.
async function fetchArtistsWithTourDates(supabase: DbClient, nowISO: string): Promise<Set<string>> {
  const rows = await everyRow<{ tours: { artist_id: string } | null }>('tour dates', (from, to) => supabase.from('tour_dates').select('id, tours(artist_id)').gte('date', nowISO).order('id').range(from, to))
  return new Set(rows.map(r => r.tours?.artist_id).filter((id): id is string => !!id))
}

/** artist_id -> how many of these events they are on the bill of. */
function countByArtist(rows: SlugUpdatedRow[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const e of rows) for (const id of new Set((e.event_artists ?? []).map(a => a.artist_id))) counts.set(id, (counts.get(id) ?? 0) + 1)
  return counts
}

// Organiser pages (/promoters/[slug]) for every organiser with an upcoming live listing, one per organiser
// (accounts sharing a website are one page). Empty ones stay out.
async function fetchPromotersWithEvents(): Promise<{ slug: string }[]> {
  return (await organiserSlugsWithEvents()).map(slug => ({ slug }))
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const supabase = createPublicClient()
  const now      = new Date().toISOString()

  const [allEventRows, folding, doorsFromText, venueRows, artistRows, westEndShows, touring, promoterRows, newsRows, hotTickets] = await Promise.all([
    fetchAllEvents(supabase, now),
    fetchFolding(supabase, now),
    fetchDoorsFromText(supabase, now),
    fetchAllVenues(supabase),
    fetchAllArtists(supabase),
    loadWestEndShows(supabase),
    fetchArtistsWithTourDates(supabase, now),
    fetchPromotersWithEvents(),
    fetchNewsStories(supabase),
    criticalRead('sitemap hot tickets', db => fetchHighDemandEvents(db)),
  ])

  const staticPages: MetadataRoute.Sitemap = [
    { url: BASE,                          lastModified: new Date(), changeFrequency: 'daily',   priority: 1.0 },
    { url: `${BASE}/events`,              lastModified: new Date(), changeFrequency: 'daily',   priority: 0.9 },
    { url: `${BASE}/on-sale-this-week`,   lastModified: new Date(), changeFrequency: 'daily',   priority: 0.8 },
    { url: `${BASE}/this-week`,           lastModified: new Date(), changeFrequency: 'daily',   priority: 0.8 },
    ...(hotTickets.length >= HOT_TICKETS_MIN_INDEXABLE ? [{ url: `${BASE}/hot-tickets`, lastModified: new Date(), changeFrequency: 'daily' as const, priority: 0.8 }] : []),
    { url: `${BASE}/west-end`,            lastModified: new Date(), changeFrequency: 'daily',   priority: 0.9 },
    { url: `${BASE}/artists`,             lastModified: new Date(), changeFrequency: 'daily',   priority: 0.7 },
    { url: `${BASE}/attractions`,         lastModified: new Date(), changeFrequency: 'daily',   priority: 0.6 },
    // Phase 5A: the editorial news hub (/news) was never in here — every
    // other static top-level page was. Individual on-sale-this-week/[slug]
    // pages are deliberately NOT added here: each one represents "this
    // week's" on-sale group for an artist and goes stale within days, so
    // indexing them long-term isn't useful the way a stable page is.
    { url: `${BASE}/news`,                lastModified: new Date(), changeFrequency: 'daily',   priority: 0.8 },
    { url: `${BASE}/widgets`,             changeFrequency: 'monthly', priority: 0.4 },
    { url: `${BASE}/calendars`,           changeFrequency: 'monthly', priority: 0.5 },
    { url: `${BASE}/new-tours`,           lastModified: new Date(), changeFrequency: 'daily', priority: 0.7 },
    { url: `${BASE}/insights`,            lastModified: new Date(), changeFrequency: 'weekly', priority: 0.6 },
    { url: `${BASE}/guides`,              changeFrequency: 'monthly', priority: 0.5 },
    { url: `${BASE}/list-your-event`,     changeFrequency: 'monthly', priority: 0.6 },
    { url: `${BASE}/add-to-phone`,        changeFrequency: 'yearly', priority: 0.3 },
    { url: `${BASE}/sell-tickets`,        changeFrequency: 'monthly', priority: 0.7 },
    ...SELL_PAGES.map(p => ({ url: `${BASE}/sell-tickets/${p.slug}`, changeFrequency: 'monthly' as const, priority: 0.6 })),
    ...GUIDES.map(g => ({ url: `${BASE}/guides/${g.slug}`, lastModified: new Date(`${g.updated}T12:00:00Z`), changeFrequency: 'monthly' as const, priority: 0.6 })),
  ]

  const cityPages: MetadataRoute.Sitemap = CITIES.map(city => ({
    url:             `${BASE}/cities/${encodeURIComponent(city.name)}`,
    lastModified:    new Date(),
    changeFrequency: 'daily' as const,
    priority:        0.8,
  }))

  const cityThisWeekPages: MetadataRoute.Sitemap = CITIES.map(city => ({
    url:             `${BASE}/cities/${encodeURIComponent(city.name)}/this-week`,
    lastModified:    new Date(),
    changeFrequency: 'daily' as const,
    priority:        0.7,
  }))

  // Tonight pages: every city, like This weekend (the list changes daily, the page is always useful).
  const cityTonightPages: MetadataRoute.Sitemap = CITIES.map(city => ({
    url:             `${BASE}/cities/${encodeURIComponent(city.name)}/tonight`,
    changeFrequency: 'daily' as const,
    priority:        0.7,
  }))

  const cityThisWeekendPages: MetadataRoute.Sitemap = CITIES.map(city => ({
    url:             `${BASE}/cities/${encodeURIComponent(city.name)}/this-weekend`,
    changeFrequency: 'daily' as const,
    priority:        0.7,
  }))

  // What the site lists: no add-ons (parking, merch: their pages are 404), no grouped or hidden copies. Every count below
  // uses this, because the pages count the same (listed_events_with_venue).
  const eventRows = allEventRows.filter(e => !folding.unlisted.has(e.id) && !isListingAddon(e.title))

  // A grouped copy is normally left out: its page names the main listing as canonical. But where that main listing has
  // since been merged or hidden back into this one, this page is the only one there is (listingTarget.ts).
  const listing = new Map<string, ListingRow>([
    ...allEventRows.map(e => [e.id, { id: e.id, slug: e.slug, title: e.title, status: e.status, start_date: e.start_date, merged_into: null, hidden: folding.hides.has(e.id), twin: hiddenTwinId(folding.hides.get(e.id)) }] as const),
    ...folding.merged.map(m => [m.id, m] as const),
  ])
  // Listings that others point at but that are not in the lists above: cancelled, or started within the last few hours
  // (whose pages still open). Read as they are, or the trail would end somewhere the page's own does not.
  const missing = new Set([...folding.canonicalOf.values(), ...[...listing.values()].flatMap(l => [l.merged_into, l.twin])].filter((id): id is string => !!id && !listing.has(id)))
  for (const m of await fetchByIds<Omit<ListingRow, 'hidden' | 'twin'>>([...missing], 'listings pointed at', ids => supabase.from('events').select('id, slug, title, status, start_date, merged_into').in('id', ids)))
    listing.set(m.id, { ...m, hidden: folding.hides.has(m.id), twin: hiddenTwinId(folding.hides.get(m.id)) })
  const standsForItself = new Set<string>()
  for (const [id, canonicalId] of folding.canonicalOf) {
    const own = listing.get(id)
    if (!own || own.merged_into || own.hidden) continue
    const opens = await openListing(canonicalId, x => listing.get(x) ?? null)
    if (!opens || opens.id === id) standsForItself.add(id)
  }
  // Likewise a copy merged into a listing that has since been cancelled (Ticketmaster relisting a show, say): its page
  // no longer redirects, so it is judged like any other.
  const aloneIds: string[] = []
  for (const m of folding.merged) {
    if ((await openListing(m.id, x => listing.get(x) ?? null))?.id !== m.id) continue
    const main = folding.canonicalOf.get(m.id), opens = main ? await openListing(main, x => listing.get(x) ?? null) : null
    if (!opens || opens.id === m.id) { aloneIds.push(m.id); standsForItself.add(m.id) }
  }
  const aloneRows = await fetchByIds<SlugUpdatedRow>(aloneIds, 'copies standing alone', ids => supabase.from('events').select(EVENT_COLUMNS).in('id', ids))
  const eventPageRows = [...allEventRows, ...aloneRows].filter(e => (!folding.unlisted.has(e.id) || standsForItself.has(e.id)) && !isListingAddon(e.title))

  // Council / tourism-board listings (workshops, markets, village events) stay on the site and city pages but are
  // left out of the sitemap, so Google's attention goes to shows people buy tickets for (3 Nov 2026).
  // Events listed by their own organiser ("List your event") always go in, whatever the category: a real event with a
  // real ticket page, written by the people running it, and often the only page on the web for a small-town gig.
  const isLocalListing = (e: SlugUpdatedRow) => e.source !== 'organiser' && (e.category === 'local' || /_council$/.test(e.source ?? ''))
  const earlier = earlierPerformanceCounts(eventRows)
  for (const e of eventPageRows) if (standsForItself.has(e.id)) earlier.set(e.slug, eventRows.filter(o => o.title === e.title && o.venue_id === e.venue_id && o.start_date < e.start_date).length)
  const artistDates = countByArtist(eventRows), countedIds = new Set(eventRows.map(e => e.id))
  // lastModified = when what the page shows last changed (migration 107), not when a sync last touched the row.
  // Only event pages that add something over the seller's own page (pageValue.ts, 18 Dec 2026).
  // Same inputs the event page uses for its robots tag: the headline act's other dates and the venue's facts.
  const venueById = new Map(venueRows.map(v => [v.id, v]))
  const stationCache = new Map<string, boolean>()
  const venueHasStation = (v: VenueRow | undefined): boolean => {
    if (!v) return false
    if (!stationCache.has(v.id)) stationCache.set(v.id, stationsNearVenue(v).length > 0)
    return stationCache.get(v.id)!
  }
  const otherDatesFor = (e: SlugUpdatedRow): number => {
    const head = (e.event_artists ?? []).filter(a => a.is_headliner).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))[0]
    return head ? Math.max(0, (artistDates.get(head.artist_id) ?? 0) - (countedIds.has(e.id) ? 1 : 0)) : 0
  }
  const venueFactsFor = (e: SlugUpdatedRow): boolean => {
    const v = e.venue_id ? venueById.get(e.venue_id) : undefined
    return venueHasFacts(v, venueHasStation(v))
  }
  const eventPages: MetadataRoute.Sitemap = eventPageRows.filter(e => !isLocalListing(e)
    && eventPageIndexable({ ...e, doors_time: e.doors_time ?? doorsFromText.get(e.id) ?? null, otherDates: otherDatesFor(e), venueFacts: venueFactsFor(e) }, { duplicate: false, earlierPerformances: earlier.get(e.slug) ?? 0 })).map(e => ({
    url:             `${BASE}/events/${e.slug}`,
    lastModified:    new Date(e.page_changed_at ?? e.created_at),
    changeFrequency: 'weekly' as const,
    priority:        0.6,
  })).filter(e => !getEventSeoAlias(e.url.split('/').pop() ?? ''))

  // One page per West End show (not per performance).
  const westEndShowPages: MetadataRoute.Sitemap = westEndShows.map(s => ({
    url:             `${BASE}/west-end/${s.slug}`,
    lastModified:    new Date(),
    changeFrequency: 'daily' as const,
    priority:        0.8,
  }))

  // No lastModified on venue/artist URLs: we have no real "last changed" date
  // for them, and stamping every URL with "now" teaches Google to ignore the
  // field for the whole sitemap (including events, where it IS accurate).
  // Only venues with something on: a venue with no upcoming events is a thin page
  // (and is served noindex), so it should not spend crawl budget.
  const venueShowCounts = new Map<string, number>()
  for (const e of eventRows) if (e.venue_id) venueShowCounts.set(e.venue_id, (venueShowCounts.get(e.venue_id) ?? 0) + 1)
  // Three or more shows, or something on plus real facts about the place (pageValue.ts, relaxed 21 Dec 2026).
  const venuePages: MetadataRoute.Sitemap = venueRows.filter(v => !v.duplicate_of && venueWorthIndexing({ upcoming: venueShowCounts.get(v.id) ?? 0, address: v.address, postcode: v.postcode, website: v.website, capacity: v.capacity, station: venueHasStation(v) })).map(v => ({
    url:             `${BASE}/venues/${v.slug}`,
    changeFrequency: 'weekly' as const,
    priority:        0.7,
  }))

  // The listing rule (two or more dates, or featured) decides which artists to put forward; the page's own rule then
  // drops the ones it marks noindex. The first counts every booking, so a page that is indexed is not lost to the count
  // changing; the second counts what the page counts (no packages, duplicates or add-ons).
  const artistBookings = countByArtist(allEventRows)
  const artistPages: MetadataRoute.Sitemap = artistRows
    .filter(a => shouldListArtistInSitemap({ name: a.name, upcomingEvents: artistBookings.get(a.id) ?? 0, isFeatured: a.is_featured })
      && shouldIndexArtistPage({ upcomingEvents: artistDates.get(a.id) ?? 0, tourDates: touring.has(a.id) ? 1 : 0, hasPhoto: !!artistPhotoUrl(a.name ?? '', a.image_url) }))
    .map(a => ({
      url:             `${BASE}/artists/${a.slug}`,
      changeFrequency: 'weekly' as const,
      priority:        0.6,
    }))
    .filter(a => !getArtistSeoAlias(a.url.split('/').pop() ?? ''))

  // "{Type} in {City}" pages (/cities/Coventry/concerts) with enough upcoming shows to be worth indexing:
  // counted as distinct shows (title + venue), so a long theatre run counts once, matching the page.
  const venueCity = new Map(venueRows.map(v => [v.id, (v.city ?? '').toLowerCase()]))
  const typeShows = new Map<string, Set<string>>()
  for (const e of eventRows) {
    const c = e.venue_id ? venueCity.get(e.venue_id) : null
    if (!c) continue
    const k = `${c}|${e.category}`
    if (!typeShows.has(k)) typeShows.set(k, new Set())
    typeShows.get(k)!.add(`${e.title.trim().toLowerCase()}|${e.venue_id}`)
  }
  const cityTypePages: MetadataRoute.Sitemap = CITIES.flatMap(city => CITY_TYPES
    .filter(t => (typeShows.get(`${city.name.toLowerCase()}|${t.category}`)?.size ?? 0) >= MIN_INDEXABLE)
    .map(t => ({ url: cityTypeUrl(city.name, t), changeFrequency: 'daily' as const, priority: 0.8 })))

  // Season and month pages lose shows as days pass, and this file is a day old before it is replaced: only the shows
  // still to come tomorrow count, or the page is noindex by then (/cities/Hull/december-2026, 29 Dec 2026).
  const tomorrow = new Date(Date.parse(now) + 86_400_000).toISOString()
  const lastingRows = eventRows.filter(e => e.start_date >= tomorrow)

  // Seasonal pages (/cities/Leeds/panto, /christmas, /new-years-eve) while the season is on, counted the same way.
  const seasonShows = new Map<string, Set<string>>()
  for (const season of SEASONS) {
    const w = seasonWindow(season)
    for (const e of lastingRows) {
      if (e.start_date < w.from || e.start_date >= w.to || !matchesSeason(season, e)) continue
      const c = e.venue_id ? venueCity.get(e.venue_id) : null
      if (!c) continue
      const k = `${c}|${season.slug}`
      if (!seasonShows.has(k)) seasonShows.set(k, new Set())
      seasonShows.get(k)!.add(`${e.title.trim().toLowerCase()}|${e.venue_id}`)
    }
  }
  const citySeasonPages: MetadataRoute.Sitemap = CITIES.flatMap(city => SEASONS
    .filter(x => (seasonShows.get(`${city.name.toLowerCase()}|${x.slug}`)?.size ?? 0) >= MIN_INDEXABLE)
    .map(x => ({ url: `${BASE}/cities/${encodeURIComponent(city.name)}/${x.slug}`, changeFrequency: 'daily' as const, priority: 0.8 })))

  // Month pages (/cities/Leeds/december-2026) for the next 12 months with 5+ shows.
  const months = upcomingMonths().map(m => ({ m, w: monthWindow(m) }))
  const monthShows = new Map<string, Set<string>>()
  for (const e of lastingRows) {
    const hit = months.find(x => e.start_date >= x.w.from && e.start_date < x.w.to)
    const c = hit && e.venue_id ? venueCity.get(e.venue_id) : null
    if (!hit || !c) continue
    const k = `${c}|${hit.m.slug}`
    if (!monthShows.has(k)) monthShows.set(k, new Set())
    monthShows.get(k)!.add(`${e.title.trim().toLowerCase()}|${e.venue_id}`)
  }
  const cityMonthPages: MetadataRoute.Sitemap = CITIES.flatMap(city => months
    .filter(x => (monthShows.get(`${city.name.toLowerCase()}|${x.m.slug}`)?.size ?? 0) >= MIN_INDEXABLE)
    .map(x => ({ url: `${BASE}/cities/${encodeURIComponent(city.name)}/${x.m.slug}`, changeFrequency: 'daily' as const, priority: 0.7 })))

  // Genre pages (/cities/Manchester/metal-gigs): concerts whose artists carry that genre, 5+ shows.
  const genreShows = new Map<string, Set<string>>()
  for (const e of eventRows) {
    if (e.category !== 'concert') continue
    const c = e.venue_id ? venueCity.get(e.venue_id) : null
    if (!c) continue
    for (const g of new Set((e.event_artists ?? []).map(a => genreForArtistGenre(a.artists?.genre)?.slug).filter(Boolean))) {
      const k = `${c}|${g}`
      if (!genreShows.has(k)) genreShows.set(k, new Set())
      genreShows.get(k)!.add(`${e.title.trim().toLowerCase()}|${e.venue_id}`)
    }
  }
  const cityGenrePages: MetadataRoute.Sitemap = CITIES.flatMap(city => CITY_GENRES
    .filter(g => (genreShows.get(`${city.name.toLowerCase()}|${g.slug}`)?.size ?? 0) >= MIN_INDEXABLE)
    .map(g => ({ url: `${BASE}/cities/${encodeURIComponent(city.name)}/${g.slug}`, changeFrequency: 'daily' as const, priority: 0.7 })))

  // A headline story older than 90 days stays while any show it covers is still to come (pageValue.ts).
  const upcomingEventIds = new Set([...listing.values()].filter(l => LIVE_EVENT_STATUSES.includes(l.status) && l.start_date >= now).map(l => l.id))
  const newsPages: MetadataRoute.Sitemap = newsRows.filter(n => storyWorthIndexing(n, Date.now(), (n.event_ids ?? []).some(id => upcomingEventIds.has(id)))).map(n => ({
    url: `${BASE}/news/${n.slug}`,
    ...(n.published_at ? { lastModified: new Date(n.published_at) } : {}),
    changeFrequency: 'weekly' as const,
    priority: 0.6,
  }))

  const promoterPages: MetadataRoute.Sitemap = promoterRows.map(p => ({
    url:             `${BASE}/promoters/${p.slug}`,
    changeFrequency: 'weekly' as const,
    priority:        0.5,
  }))

  const pages = { static: staticPages, news: newsPages, promoters: promoterPages, cities: cityPages, cityTypes: cityTypePages, citySeasons: citySeasonPages, cityMonths: cityMonthPages, cityGenres: cityGenrePages, thisWeek: cityThisWeekPages, thisWeekend: cityThisWeekendPages, tonight: cityTonightPages, westEnd: westEndShowPages, events: eventPages, venues: venuePages, artists: artistPages }
  console.info('[sitemap]', JSON.stringify({ read: { events: allEventRows.length, venues: venueRows.length, artists: artistRows.length, unlisted: folding.unlisted.size, merged: folding.merged.length, standAlone: standsForItself.size, doorsFromText: doorsFromText.size }, listed: Object.fromEntries(Object.entries(pages).map(([k, v]) => [k, v.length])) }))
  return Object.values(pages).flat()
}
