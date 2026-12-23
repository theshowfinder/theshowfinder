import { GUIDES } from '@/lib/guides'
import { eventWorthIndexing, storyWorthIndexing, venueWorthIndexing, type EventValueInput } from '@/lib/pageValue'
import { withDbRetry } from '@/lib/dbResult'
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
import { fetchWestEndShows } from '@/lib/showPool'
import { LIVE_EVENT_STATUSES } from '@/lib/eventPools'
import { shouldListArtistInSitemap } from '@/lib/artistEvents'
import { repeatPerformanceSlugs } from '@/lib/repeatPerformances'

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

type VenueRow       = { id: string; slug: string; city: string | null; address: string | null; postcode: string | null; website: string | null; capacity: number | null; lat: number | null; lng: number | null }
type ArtistRow      = { id: string; slug: string; name: string | null; is_featured: boolean | null }
type SlugUpdatedRow = { id: string; slug: string; title: string; created_at: string; page_changed_at: string | null; venue_id: string | null; start_date: string; category: string; source: string | null; event_artists?: Array<{ artist_id: string; is_headliner: boolean | null; order: number | null; artists: { genre: string | null } | null }> | null; age?: string | null } & EventValueInput
type DbClient       = ReturnType<typeof createPublicClient>

// Reliability (ChatGPT code review, 21 Dec 2026): every query below is retried and THROWS if the database still
// fails (src/lib/dbResult.ts). It used to swallow errors, so one failed page of 1,000 events quietly vanished from the
// sitemap. Throwing during the daily regeneration keeps the last good sitemap served; at build time it fails the
// deploy, which leaves the previous deployment live.

type NewsRow = { slug: string; published_at: string | null; is_headline: boolean | null; event_ids: string[] | null }

// Published news stories from the last year (tour announcements): Bing flagged them as missing (Nov 2026).
async function fetchNewsStories(supabase: DbClient): Promise<NewsRow[]> {
  const since = new Date(Date.now() - 365 * 86_400_000).toISOString()
  const { data } = await withDbRetry(() => supabase.from('news_stories').select('slug, published_at, is_headline, event_ids').eq('status', 'published')
    .gte('published_at', since).order('published_at', { ascending: false }).limit(3000), 'sitemap news') as unknown as { data: NewsRow[] | null }
  return data ?? []
}

async function countRows(run: () => PromiseLike<{ count: number | null; error: { code?: string; message?: string } | null }>, label: string): Promise<number> {
  const { count } = await withDbRetry(run, label)
  return count ?? 0
}

async function fetchEventsBetween(supabase: DbClient, fromISO: string, toISO: string | null, label: string): Promise<SlugUpdatedRow[]> {
  const rows: SlugUpdatedRow[] = []
  let lastId: string | null = null
  for (let page = 1; page <= 100; page++) {
    const after: string | null = lastId
    const { data } = await withDbRetry(() => {
      let q = supabase
        .from('events')
        .select('id, slug, title, created_at, page_changed_at, venue_id, start_date, category, source, tickets_url, see_tickets_affiliate_url, gigsberg_affiliate_url, stubhub_url, ttd_url, own_ticket_url, price_from, resale_from, stubhub_from, doors_time, support:details->support, age:details->>age, event_artists(artist_id, is_headliner, order, artists(genre))')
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
    if (batch.length < PAGE_SIZE) break
    lastId = batch[batch.length - 1].id
  }
  return rows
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
  const parts = await Promise.all(bands.map(([from, to], i) => fetchEventsBetween(supabase, from, to, `band ${i + 1}`)))
  return parts.flat().sort((a, b) => a.start_date.localeCompare(b.start_date) || a.id.localeCompare(b.id))
}

// Ids of events folded into a canonical event (premium / lounge / VIP packages
// and repeat source records, event_canonical_map.is_canonical = false). Their
// pages canonical to the main event page and are noindex, so they are left out
// of the sitemap. Returns null when the lookup fails: the caller then keeps the
// full list rather than dropping real events.
async function fetchDuplicateEventIds(supabase: DbClient): Promise<Set<string> | null> {
  const ids = new Set<string>()
  try {
    for (let from = 0; from < 20 * PAGE_SIZE; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from('event_canonical_map')
        .select('id')
        .eq('is_canonical', false)
        .order('id')
        .range(from, from + PAGE_SIZE - 1) as unknown as { data: { id: string }[] | null; error: { message: string } | null }
      if (error) throw new Error(error.message)
      for (const r of data ?? []) ids.add(r.id)
      if ((data ?? []).length < PAGE_SIZE) break
    }
    // Shows hidden by the listing check answer 404 or redirect to their twin, so they are never sitemap pages (full
    // audit, 23 Dec 2026: 36 sitemap URLs returned 404 this way).
    const { data: hidden, error: hiddenError } = await supabase.from('listing_hides').select('event_id').limit(5000) as unknown as { data: { event_id: string }[] | null; error: { message: string } | null }
    if (hiddenError) throw new Error(hiddenError.message)
    for (const r of hidden ?? []) ids.add(r.event_id)
    return ids
  } catch (err) {
    console.error('[sitemap] duplicate event lookup failed', err)
    return null
  }
  return ids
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
        .select('id, slug, city, address, postcode, website, capacity, lat, lng')
        .not('slug', 'is', null)
        .order('id')
        .range(from, from + PAGE_SIZE - 1), `sitemap venues page ${i + 1}`) as unknown as Promise<{ data: VenueRow[] | null }>
    }),
  )
  return pages.flatMap(p => p.data ?? [])
}

async function fetchAllArtists(supabase: DbClient): Promise<ArtistRow[]> {
  const total = await countRows(() => supabase.from('artists').select('*', { count: 'exact', head: true }), 'sitemap artist count')
  if (total === 0) return []

  const pageCount = Math.ceil(total / PAGE_SIZE)
  const pages = await Promise.all(
    Array.from({ length: pageCount }, (_, i) => {
      const from = i * PAGE_SIZE
      return withDbRetry(() => supabase
        .from('artists')
        .select('id, slug, name, is_featured')
        .order('id')
        .range(from, from + PAGE_SIZE - 1), `sitemap artists page ${i + 1}`) as unknown as Promise<{ data: ArtistRow[] | null }>
    }),
  )
  return pages.flatMap(p => p.data ?? [])
}

// artist_id -> number of upcoming, live events they are linked to. Used to keep
// near-empty artist pages (no upcoming shows, or a single show that already has
// its own page) out of the sitemap: thousands of those were sitting at
// "Discovered - currently not indexed" in Search Console.
async function fetchArtistUpcomingCounts(supabase: DbClient, nowISO: string): Promise<Map<string, number> | null> {
  // No exact count here: `count=exact` on this embedded inner join returns a
  // 500 (statement timeout) on production, which used to silently empty the map
  // and drop every artist from the sitemap. Page in waves until a short page.
  const WAVE = 6
  const counts = new Map<string, number>()
  try {
    for (let wave = 0; wave < 30; wave++) {
      const pages = await Promise.all(
        Array.from({ length: WAVE }, (_, i) => {
          const from = (wave * WAVE + i) * PAGE_SIZE
          return supabase
            .from('event_artists')
            .select('artist_id, events!inner(start_date, status, merged_into)')
            .gte('events.start_date', nowISO)
            .is('events.merged_into', null)   // folded copies are not other dates (the page doesn't count them either)
            .in('events.status', LIVE_EVENT_STATUSES)
            .order('event_id')
            .order('artist_id')
            .range(from, from + PAGE_SIZE - 1) as unknown as PromiseLike<{ data: { artist_id: string }[] | null; error: { message: string } | null }>
        }),
      )
      let short = false
      for (const page of pages) {
        if (page.error) throw new Error(page.error.message)
        const rows = page.data ?? []
        for (const row of rows) counts.set(row.artist_id, (counts.get(row.artist_id) ?? 0) + 1)
        if (rows.length < PAGE_SIZE) short = true
      }
      if (short) return counts
    }
    return counts
  } catch (err) {
    console.error('[sitemap] artist event counts failed; listing all named artists', err)
    return null
  }
}

// Organiser pages (/promoters/[slug]) for every organiser with an upcoming live listing, one per organiser
// (accounts sharing a website are one page). Empty ones stay out.
async function fetchPromotersWithEvents(): Promise<{ slug: string }[]> {
  return (await organiserSlugsWithEvents()).map(slug => ({ slug }))
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const supabase = createPublicClient()
  const now      = new Date().toISOString()

  const [allEventRows, duplicateIds, venueRows, artistRows, westEndShows, artistCounts, promoterRows, newsRows] = await Promise.all([
    fetchAllEvents(supabase, now),
    fetchDuplicateEventIds(supabase),
    fetchAllVenues(supabase),
    fetchAllArtists(supabase),
    fetchWestEndShows(supabase),
    fetchArtistUpcomingCounts(supabase, now),
    fetchPromotersWithEvents(),
    fetchNewsStories(supabase),
  ])

  const staticPages: MetadataRoute.Sitemap = [
    { url: BASE,                          lastModified: new Date(), changeFrequency: 'daily',   priority: 1.0 },
    { url: `${BASE}/events`,              lastModified: new Date(), changeFrequency: 'daily',   priority: 0.9 },
    { url: `${BASE}/on-sale-this-week`,   lastModified: new Date(), changeFrequency: 'daily',   priority: 0.8 },
    { url: `${BASE}/this-week`,           lastModified: new Date(), changeFrequency: 'daily',   priority: 0.8 },
    { url: `${BASE}/hot-tickets`,         lastModified: new Date(), changeFrequency: 'daily',   priority: 0.8 },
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

  // Long runs list one event per performance; only the soonest few are indexable.
  // Package / duplicate records are excluded: they canonical to the main event.
  const eventRows = duplicateIds ? allEventRows.filter(e => !duplicateIds.has(e.id)) : allEventRows
  // Council / tourism-board listings (workshops, markets, village events) stay on the site and city pages but are
  // left out of the sitemap, so Google's attention goes to shows people buy tickets for (3 Nov 2026).
  // Events listed by their own organiser ("List your event") always go in, whatever the category: a real event with a
  // real ticket page, written by the people running it, and often the only page on the web for a small-town gig.
  const isLocalListing = (e: SlugUpdatedRow) => e.source !== 'organiser' && (e.category === 'local' || /_council$/.test(e.source ?? ''))
  const repeatSlugs = repeatPerformanceSlugs(eventRows)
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
    if (!head || !artistCounts) return 0
    return Math.max(0, (artistCounts.get(head.artist_id) ?? 1) - 1)
  }
  const venueFactsFor = (e: SlugUpdatedRow): boolean => {
    const v = e.venue_id ? venueById.get(e.venue_id) : undefined
    return !!v?.postcode?.trim() && ((v?.capacity ?? 0) > 0 || !!v?.website?.trim() || venueHasStation(v))
  }
  const eventPages: MetadataRoute.Sitemap = eventRows.filter(e => !repeatSlugs.has(e.slug) && !isLocalListing(e)
    && eventWorthIndexing({ ...e, otherDates: otherDatesFor(e), venueFacts: venueFactsFor(e) })).map(e => ({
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
  const venuePages: MetadataRoute.Sitemap = venueRows.filter(v => venueWorthIndexing({ upcoming: venueShowCounts.get(v.id) ?? 0, address: v.address, postcode: v.postcode, website: v.website, capacity: v.capacity, station: venueHasStation(v) })).map(v => ({
    url:             `${BASE}/venues/${v.slug}`,
    changeFrequency: 'weekly' as const,
    priority:        0.7,
  }))

  const artistPages: MetadataRoute.Sitemap = artistRows
    .filter(a => shouldListArtistInSitemap({
      name: a.name,
      upcomingEvents: artistCounts ? (artistCounts.get(a.id) ?? 0) : 2,
      isFeatured: a.is_featured,
    }))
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

  // Seasonal pages (/cities/Leeds/panto, /christmas, /new-years-eve) while the season is on, counted the same way.
  const seasonShows = new Map<string, Set<string>>()
  for (const season of SEASONS) {
    const w = seasonWindow(season)
    for (const e of eventRows) {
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
  for (const e of eventRows) {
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
  const upcomingEventIds = new Set(allEventRows.map(e => e.id))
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

  return [...staticPages, ...newsPages, ...promoterPages, ...cityPages, ...cityTypePages, ...citySeasonPages, ...cityMonthPages, ...cityGenrePages, ...cityThisWeekPages, ...cityThisWeekendPages, ...cityTonightPages, ...westEndShowPages, ...eventPages, ...venuePages, ...artistPages]
}
