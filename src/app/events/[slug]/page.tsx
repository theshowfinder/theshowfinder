// Cached on the CDN and refreshed in the background (was force-dynamic, which
// rebuilt the page from the database on every request).
export const revalidate = 604800   // a week as a backstop; rebuilt sooner only when the show changes (src/lib/changedPages.ts)
// A page render that takes longer than this has hit a database problem: stop and keep serving the cached copy
// instead of holding a function open for 5 minutes (29 Oct 2026 outage: 26,000 renders stuck for 300s each).
export const maxDuration = 60

// Opt this dynamic route into on-demand static generation: no pages are built
// ahead of time, but each page is generated on first request, then cached on
// the CDN and refreshed in the background (see `revalidate` above).
export async function generateStaticParams() {
  return []
}

import { isTicketmasterDestination } from '@/lib/outboundGuard'
import { eventPageIndexable, venueHasFacts } from '@/lib/pageValue'
import { plausibleResaleFrom } from '@/lib/resalePrice'
import { looksLikeFootballFixture } from '@/lib/stubhubDomain'
import { cache } from 'react'
import SetBrowseCity from '@/components/browse/SetBrowseCity'
import { notFound, permanentRedirect } from 'next/navigation'
import Image from 'next/image'
import Link from 'next/link'
import type { Metadata } from 'next'
import { createPublicClient } from '@/lib/supabase/public'
import { idTailPattern, slugIdTail } from '@/lib/renamedEvents'
import type { EventCategory, EventStatus } from '@/lib/types/database'
import { ticketmasterOutLink, isTicketmasterCommissionEligible, outLink, expediaHotelSearchUrl } from '@/lib/affiliate'
import { CopyLinkButton } from '@/components/CopyLinkButton'
import { TrackedTicketLink } from '@/components/TrackedTicketLink'
import { jsonLdScript, buildEventSchema, buildBreadcrumbSchema, earliestOnSale } from '@/lib/jsonld'
import { ticketPurchaseDisabledStatus, LIVE_EVENT_STATUSES, fetchCityEventsAhead } from '@/lib/eventPools'
import { isBareProviderHomepage } from '@/lib/intelligence'
import { getEventSeoAlias } from '@/lib/seoAliases'
import { eventImageUrl, artistPhotoUrl, isGenericEventImage } from '@/lib/eventImages'
import { cityPagePath } from '@/lib/cities'
import { createAdminClient } from '@/lib/supabase/admin'
import { pickSeeTicketsPrice, type CatalogueRowPrice } from '@/lib/seeTicketsPrice'
import NewsletterInline from '@/components/NewsletterInline'
import ShareButton from '@/components/ShareButton'
import { ArtistsInCity, SimilarArtists } from '@/components/RelatedArtists'
import SaveButton from '@/components/SaveButton'
import EventReminder from '@/components/EventReminder'
import FollowButton from '@/components/FollowButton'
import ArtistAlertCard from '@/components/ArtistAlertCard'
import { artistAlertCopy } from '@/lib/artistAlertCopy'
import { canRemind } from '@/lib/reminders'
import { reissuedEventIds } from '@/lib/onsaleReissued'
import { formatShareWhen } from '@/lib/shareText'
import EventCard from '@/components/EventCard'
import { buildShareText } from '@/lib/shareText'
import { googleCalendarUrl } from '@/lib/ics'
import { displayTitle, londonTimeSuffix, londonTimeOrNull, venueLabel } from '@/lib/displayTitle'
import { eventSeoTitle, eventSeoDescription } from '@/lib/eventSeo'
import { buildEventFaq, cleanBoxOffice, cleanVenueNote, type EventDetails, type VenueDetails } from '@/lib/eventDetails'
import ShowDatesList from '@/components/ShowDatesList'
import BeforeTheShow from '@/components/BeforeTheShow'
import { monetisedOwnLink } from '@/lib/ownLinkAffiliate'
import { PLACEMENT_COLUMNS, pickNearbyForPage, type Placement } from '@/lib/localPlacements'
import { fetchMainVenues } from '@/lib/mainVenuesQuery'
import type { MainVenue } from '@/lib/mainVenues'
import type { ShowDate } from '@/lib/showDates'
import { toArtistEventRows, type ArtistEventLink, type ArtistEventRow } from '@/lib/artistEvents'
import { dropDuplicateEvents } from '@/lib/listedEvents'
import { isSeeTicketsRunPage } from '@/lib/seeTicketsWestEnd'
import { isEventPast } from '@/lib/pastEvents'
import { isListingAddon } from '@/lib/listingAddons'
import { doorsTimeOf } from '@/lib/doorsTime'
import { parseFinishTime, parseActTimes, type ActTime } from '@/lib/showTimes'
import ClaimTickets from '@/components/tickets/ClaimTickets'
import OrganiserEventStats from '@/components/OrganiserEventStats'
import VenueViewBeacon from '@/components/VenueViewBeacon'
import { loadOrganiserGroup, loadOrganiserEvents } from '@/lib/organiserGroup'
import { buildSiblingOffers, type SiblingEvent, type SiblingOffer } from '@/lib/eventOffers'
import { withDbRetry, throwIfDbFailure } from '@/lib/dbResult'
import { criticalRead } from '@/lib/criticalRead'
import { hiddenTwinId, openListing, sameRunSlug, type ListingRow } from '@/lib/listingTarget'
import { multiDayStem, multiDayLabel, datesConfirmed, sortDayOptions, isPass } from '@/lib/multiDay'
import { stationsNearVenue } from '@/lib/venueStations'
import { stationLabel } from '@/lib/nearestStations'
import { glanceFacts } from '@/lib/glanceFacts'
import { timeKind as showTimeKind, timeLabel, timeNote } from '@/lib/timeTruth'

// ── Types ──────────────────────────────────────────────────────────────────

interface ArtistRow {
  is_headliner: boolean
  order: number
  artist: { id: string; name: string; slug: string | null; genre: string | null; image_url: string | null } | null
}

interface EventDetail {
  id: string
  // Migration 090: set when this listing was merged into another copy of the same show (another room / venue
  // record of the same building, or a council copy). Its page then redirects there.
  merged_into?: string | null
  // Council / tourism listing pages of merged copies: shown only when the event has no seller at all.
  info_links?: { source: string | null; url: string }[] | null
  title: string
  slug: string
  description: string | null
  category: EventCategory
  start_date: string
  end_date: string | null
  onsale_date: string | null
  presale_start: string | null
  public_onsale_start: string | null
  doors_time: string | null
  /** From the listing text (showTimes.ts): the stated finish time and act-by-act times, never guessed. */
  finish_time?: string | null
  act_times?: ActTime[]
  details: EventDetails | null
  image_url: string | null
  price_from: number | null
  price_to: number | null
  // Migration 097: where the price came from (See Tickets feed, or typed in admin) and the Gigsberg resale floor.
  price_source?: string | null
  price_checked_at?: string | null
  resale_from?: number | null
  resale_source?: string | null
  // Migration 100: Theatre Tickets Direct show page and its from-price (London theatre).
  ttd_url?: string | null
  ttd_price?: number | null
  /** Cheapest StubHub price in pounds, set nightly from its catalogue. Counts as a price for indexing (pageValue.ts). */
  stubhub_from?: number | null
  currency: string
  tickets_url: string | null
  own_ticket_url: string | null
  source: string | null
  viagogo_url: string | null
  stubhub_url: string | null
  gigsberg_url: string | null
  gigsberg_affiliate_url: string | null
  see_tickets_affiliate_url: string | null
  gigsberg_highlighted: boolean
  gigsberg_highlight_until: string | null
  gigsberg_inventory_status: string | null
  status: EventStatus
  tags: string[] | null
  venue: {
    id: string; name: string; slug: string | null; address: string; city: string; postcode: string; website: string | null; capacity?: number | null
    lat?: number | null; lng?: number | null
    details: VenueDetails | null
  } | null
  artists: ArtistRow[]
}

// ── Data fetching ───────────────────────────────────────────────────────────

const eventSelect = (withDetails: boolean) => `
      id, title, slug, description, category,
      start_date, end_date, onsale_date, presale_start, public_onsale_start, doors_time,${withDetails ? ' details, merged_into, info_links,' : ''}
      image_url, price_from, price_to, currency, price_source, price_checked_at, resale_from, resale_source, ttd_url, ttd_price, stubhub_from,
      tickets_url, own_ticket_url, source, viagogo_url, stubhub_url, gigsberg_url, gigsberg_affiliate_url, see_tickets_affiliate_url,
      gigsberg_highlighted, gigsberg_highlight_until, gigsberg_inventory_status, status, tags,
      venue:venues(id, name, slug, address, city, postcode, website, capacity, lat, lng${withDetails ? ', details' : ''}),
      artists:event_artists(
        is_headliner, order,
        artist:artists(id, name, slug, genre, image_url)
      )
    `

const getEvent = cache(async (slug: string): Promise<EventDetail | null> => {
  const supabase = createPublicClient()
  // Retried, and a database failure throws rather than returning "no such event": a Supabase blip must not turn a
  // real show into a 404 (src/lib/dbResult.ts, 21 Dec 2026). Only "0 rows" means the event is gone.
  const { data, error } = await withDbRetry(() => supabase.from('events').select(eventSelect(true)).eq('slug', slug).single(), `event ${slug}`)
  throwIfDbFailure(error, `event ${slug}`)
  if (!data) return null
  const event = data as unknown as EventDetail
  event.details = event.details ?? null
  if (event.venue) event.venue.details = event.venue.details ?? null
  // The feed rarely fills doors_time, but the listing text often says it ("DOORS: 19:00 START: 20:00").
  event.doors_time = doorsTimeOf(event)
  // Finish time and act times only when the listing states them (Chris, 18 Dec 2026: no misleading set times).
  const listingText = `${event.description ?? ''} ${event.details ? JSON.stringify(event.details) : ''}`
  const startHHMM = londonTimeOrNull(event.start_date)
  event.finish_time = parseFinishTime(listingText, startHHMM)
  event.act_times = parseActTimes(listingText, startHHMM)

  // Ticketmaster's UK feed almost never supplies a price. When this event is
  // matched to a See Tickets listing, use that listing's face-value minimum so
  // the page can say "From £x" (and the Event schema can carry a real price).
  // The catalogue table is not publicly readable, hence the server-side client.
  // The price counts towards whether the page is indexed (pageValue.ts), so a
  // failed lookup is an error, not "no price". Without the key (previews) the
  // price is left blank, as before.
  if (event.price_from == null && event.see_tickets_affiliate_url && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const { data: rows } = await withDbRetry(() => createAdminClient()
      .from('see_tickets_catalogue_events')
      .select('min_price, max_price')
      .eq('matched_event_id', event.id)
      .is('gone_at', null)
      .abortSignal(AbortSignal.timeout(10_000)), `event price ${slug}`) as unknown as { data: CatalogueRowPrice[] | null }
    const price = pickSeeTicketsPrice(rows)
    if (price) {
      event.price_from = price.from
      event.price_to = price.to
      event.currency = 'GBP'
    }
  }
  return event
})

// ── Canonical grouping ──────────────────────────────────────────────────────
// Premium / lounge / VIP packages and repeat source records for the same
// artist + venue + day are grouped under ONE canonical event (migration
// 055/056, event_canonical_map). A duplicate's URL still resolves, but it
// points search engines at the canonical event and stays out of the index;
// the canonical page shows the duplicates' ticket links as extra options.
// An event the map has not seen yet (imported since the last refresh) is
// treated as its own canonical event.
// A failed lookup throws (criticalRead): read as "not a duplicate", it would put
// the copy in the index under its own address for as long as the page is cached.
const getCanonicalInfo = cache((eventId: string, own: { tickets_url: string | null; see_tickets_affiliate_url: string | null; gigsberg_affiliate_url: string | null }) =>
  criticalRead(`event grouping ${eventId}`, async supabase => {
    const none = { canonicalSlug: null as string | null, offers: [] as SiblingOffer[] }
    const { data: m, error } = await supabase
      .from('event_canonical_map')
      .select('canonical_id, is_canonical')
      .eq('id', eventId)
      .maybeSingle() as unknown as { data: { canonical_id: string; is_canonical: boolean } | null; error: Parameters<typeof throwIfDbFailure>[0] }
    throwIfDbFailure(error, `event grouping ${eventId}`)
    if (!m) return none
    if (!m.is_canonical) {
      // The page that really opens: the grouped listing may itself have been merged or hidden since, sometimes into
      // this very one, which is then its own page (listingTarget.ts).
      return { canonicalSlug: (await openListing(m.canonical_id, readListing))?.slug ?? null, offers: [] as SiblingOffer[] }
    }
    const { data: members } = await supabase
      .from('event_canonical_map')
      .select('id, is_package')
      .eq('canonical_id', eventId)
      .neq('id', eventId)
      .limit(40) as unknown as { data: { id: string; is_package: boolean }[] | null }
    const ids = (members ?? []).map(r => r.id)
    if (!ids.length) return none
    const pkg = new Map((members ?? []).map(r => [r.id, r.is_package]))
    const { data: rows } = await supabase
      .from('events')
      .select('id, slug, title, start_date, source, tickets_url, see_tickets_affiliate_url, gigsberg_affiliate_url')
      .in('id', ids)
      .is('merged_into', null)   // a merged copy's seller links were already moved onto this event
      .in('status', LIVE_EVENT_STATUSES)
      .gte('start_date', new Date().toISOString())
    const siblings: SiblingEvent[] = ((rows ?? []) as unknown as Omit<SiblingEvent, 'is_package'>[])
      .map(r => ({ ...r, is_package: pkg.get(r.id) ?? false }))
    return { canonicalSlug: null as string | null, offers: buildSiblingOffers(own, siblings) }
  }))

/** One listing with everything that can send it elsewhere (listingTarget.ts). */
const readListing = cache((id: string): Promise<ListingRow | null> => criticalRead(`listing ${id}`, async db => {
  const [e, h] = await Promise.all([
    db.from('events').select('id, slug, title, status, start_date, merged_into').eq('id', id).maybeSingle(),
    db.from('listing_hides').select('event_id, reason').eq('event_id', id).maybeSingle(),
  ])
  throwIfDbFailure(e.error, `listing ${id}`)
  throwIfDbFailure(h.error, `listing hide ${id}`)
  const hide = h.data as { reason: string | null } | null
  return e.data ? { ...(e.data as unknown as Omit<ListingRow, 'hidden' | 'twin'>), hidden: !!hide, twin: hiddenTwinId(hide?.reason) } : null
}))

type OurTicketType = { id: string; name: string; price_pence: number; max_per_order: number; active: boolean; sales_start: string | null; sales_end: string | null; capacity: number; sold: number }

// ── Multi-day events ────────────────────────────────────────────────────────
// The days and passes of one event (Royal Ascot Day 1-5, Country to Country Friday/Saturday/Sunday, Continental Cup
// Day 1-4) are folded onto this page by the nightly facts check (src/lib/multiDay.ts). List them as ticket options.
type DayOption = { id: string; slug: string; title: string; start_date: string; tickets_url: string | null; see_tickets_affiliate_url: string | null; gigsberg_affiliate_url: string | null }
const getDayOptions = cache(async (event: DayOption): Promise<DayOption[]> => {
  const stem = multiDayStem(event.title)
  if (!stem) return []
  try {
    const { data } = await createPublicClient().from('events')
      .select('id, slug, title, start_date, tickets_url, see_tickets_affiliate_url, gigsberg_affiliate_url')
      .eq('merged_into', event.id).in('status', LIVE_EVENT_STATUSES).gte('start_date', new Date().toISOString()).limit(30) as unknown as { data: DayOption[] | null }
    const key = (t: string) => (multiDayStem(t) ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    const days = (data ?? []).filter(d => key(d.title) === key(event.title))
    return days.length ? sortDayOptions([event, ...days]) : []
  } catch (err) {
    console.error('[event] day options lookup failed', err)
    return []
  }
})

// ── Related events (internal links) ─────────────────────────────────────────

// The act's other dates count towards whether the page is indexed (pageValue.ts), so a failed lookup throws: read as
// "no other dates" it left good pages noindex for up to a week (BL-01, 29 Dec 2026).
const getRelatedEvents = cache((event: EventDetail, headlinerId: string | null) => criticalRead(`event related ${event.slug}`, async supabase => {
  const nowISO = new Date().toISOString()
  const [venueRes, artistRes] = await Promise.all([
    event.venue
      ? supabase
          .from('listed_events_with_venue')
          .select('id, slug, title, start_date, status')
          .eq('venue_id', event.venue.id)
          .neq('id', event.id)
          .gte('start_date', nowISO)
          .in('status', LIVE_EVENT_STATUSES)
          .order('start_date', { ascending: true })
          .limit(6)
      : Promise.resolve({ data: [] as { id: string; slug: string; title: string; start_date: string; status: string }[] }),
    headlinerId
      ? supabase
          .from('event_artists')
          .select('events!inner(id, slug, title, start_date, status, venue:venues(name, city))')
          .eq('artist_id', headlinerId)
          .neq('events.id', event.id)
          .is('events.merged_into', null)   // a folded copy is not another date (the sitemap doesn't count it either)
          .gte('events.start_date', nowISO)
          .in('events.status', LIVE_EVENT_STATUSES)
          .limit(40)
      : Promise.resolve({ data: [] }),
  ])
  const venueEvents = (venueRes.data ?? []) as { id: string; slug: string; title: string; start_date: string }[]
  const artistEvents: ArtistEventRow[] = (await dropDuplicateEvents(supabase, toArtistEventRows(artistRes.data as unknown as ArtistEventLink[]))).slice(0, 8)
  return { venueEvents, artistEvents }
}))

// ── Ticket providers ────────────────────────────────────────────────────────

// Cheapest StubHub price in pounds (set nightly from the StubHub catalog). Read on its own and
// error-tolerant, so the page still renders if the column is not there yet.
async function loadStubHubFrom(eventId: string): Promise<number | null> {
  try {
    const { data } = await createPublicClient().from('events').select('stubhub_from').eq('id', eventId).maybeSingle() as unknown as { data: { stubhub_from: number | null } | null }
    const v = data?.stubhub_from
    return v != null && Number(v) > 0 ? Number(v) : null
  } catch { return null }
}

/** True when StubHub's catalogue has this act on other dates but nothing on this show's date. Error-tolerant. */
async function stubhubHasOnlyOtherDates(title: string, startISO: string): Promise<boolean> {
  const stem = title.replace(/\s+[-–|:(].*$/, '').trim()
  if (stem.length < 4) return false
  try {
    const day = new Date(startISO).toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
    const today = new Date().toISOString().slice(0, 10)
    // Admin client (server only): the catalogue table is not public.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (createAdminClient() as any).from('stubhub_catalogue_events').select('event_date')
      .ilike('name', `${stem.replace(/[\\%_]/g, '\\$&')}%`).gte('event_date', today).is('gone_at', null).limit(200)
    const dates = ((data ?? []) as Array<{ event_date: string | null }>).map(r => r.event_date).filter(Boolean)
    return dates.length > 0 && !dates.includes(day)
  } catch { return false }
}

function buildProviders(event: Pick<EventDetail, 'slug' | 'title' | 'status' | 'category' | 'source' | 'ttd_url' | 'ttd_price' | 'price_from' | 'price_source' | 'resale_from' | 'presale_start' | 'public_onsale_start' | 'onsale_date' | 'tickets_url' | 'viagogo_url' | 'stubhub_url' | 'gigsberg_url' | 'gigsberg_affiliate_url' | 'see_tickets_affiliate_url' | 'gigsberg_inventory_status'>, stubhubFrom: number | null = null, opts: { noStubhubSearch?: boolean } = {}) {
  const mainPrimary = event.tickets_url
    ? [{ name: 'Ticketmaster', tagline: 'Official UK tickets', bg: '#026CDF', href: ticketmasterOutLink(event.tickets_url, `evt-${event.slug}`) }]
    : event.gigsberg_affiliate_url
      ? [{ name: 'Gigsberg', tagline: event.gigsberg_inventory_status === 'available' ? `Secondary-market tickets via Gigsberg${event.resale_from ? ` · from ${money(event.resale_from, '£')}` : ''}` : 'Check availability on Gigsberg', bg: '#1a1f6e', href: outLink('gb', event.gigsberg_affiliate_url) }]
    : []
  // See Tickets is an official booking agent (primary, not resale), and it is
  // the only affiliate partner for West End runs — list it with the primary
  // sellers so those pages lead with it.
  const stPrice = event.price_source === 'See Tickets' && event.price_from ? ` · from ${money(event.price_from, '£')}` : ''
  const seeTickets = event.see_tickets_affiliate_url
    ? [{ name: 'See Tickets', tagline: (isSeeTicketsRunPage(event.see_tickets_affiliate_url) ? 'Official booking agent · pick your date on their page' : 'Official booking agent') + stPrice, bg: '#E4022D', href: outLink('st', event.see_tickets_affiliate_url, `evt-${event.slug}`) }]
    : []
  // Ticketmaster pays no commission during presale and the first 24 hours of
  // general on-sale. In that window, when See Tickets (the official booking agent,
  // which does pay) also has this show, list it first. Ticketmaster stays right
  // there as the second option, so fans can still get presale access.
  // Theatre Tickets Direct: official London theatre agent (STAR member), from-price from its feed.
  const theatreTicketsDirect = event.ttd_url
    ? [{ name: 'Theatre Tickets Direct', tagline: `Official theatre agent${event.ttd_price ? ` · from ${money(event.ttd_price, '£')}` : ''}`, bg: '#7b1e3a', href: outLink('td', event.ttd_url, `evt-${event.slug}`) }]
    : []
  // Same window, no See Tickets, and Gigsberg has tickets listed: Gigsberg (which pays) goes first, Ticketmaster
  // stays right under it for presale access.
  const gigsbergLeads = !!event.tickets_url && !isTicketmasterCommissionEligible(event) && !seeTickets.length
    && !!event.gigsberg_affiliate_url && event.gigsberg_inventory_status === 'available'
  const gigsbergLead = gigsbergLeads
    ? [{ name: 'Gigsberg', tagline: `Resale · tickets listed now${event.resale_from ? ` · from ${money(event.resale_from, '£')}` : ''}`, bg: '#1a1f6e', href: outLink('gb', event.gigsberg_affiliate_url!) }]
    : []
  const primary = gigsbergLeads
    ? [...gigsbergLead, ...mainPrimary, ...theatreTicketsDirect]
    : !isTicketmasterCommissionEligible(event) && seeTickets.length
      ? [...seeTickets, ...mainPrimary, ...theatreTicketsDirect]
      : [...mainPrimary, ...seeTickets, ...theatreTicketsDirect]
  const resale = [
    ...(event.tickets_url && event.gigsberg_affiliate_url && !gigsbergLeads ? [{ name: 'Gigsberg', bg: '#1a1f6e', href: outLink('gb', event.gigsberg_affiliate_url), price: event.resale_from ? `from ${money(event.resale_from, '£')}` : undefined }] : []),
    ...(!event.tickets_url && !event.gigsberg_affiliate_url && event.gigsberg_url && !isBareProviderHomepage(event.gigsberg_url) ? [{ name: 'Gigsberg', bg: '#1a1f6e', href: outLink('gb', event.gigsberg_url) }] : []),
    ...(event.viagogo_url && !isBareProviderHomepage(event.viagogo_url) ? [{ name: 'Viagogo', bg: '#00a650', href: outLink('vg', event.viagogo_url) }] : []),
    ...(event.stubhub_url && !isBareProviderHomepage(event.stubhub_url) ? [{ name: 'StubHub', bg: '#400078', href: outLink('sh', event.stubhub_url), price: stubhubFrom ? `from ${money(stubhubFrom, '£')}` : undefined }] : []),
  ]
  // Viagogo, StubHub and Vivid Seats on every show: a search for this show on each, in its own colours, so fans can
  // compare resale. Plain links until those affiliate programmes approve us; the /out hop then wraps them with the
  // tracking template (VIAGOGO_ / STUBHUB_ / VIVIDSEATS_AFFILIATE_TEMPLATE) with no page change needed.
  // Not on local council / tourism listings (village fetes, workshops): resale sites never carry those.
  // Also not on organiser listings ("List your event"): their tickets are only on the organiser's own page.
  const isLocal = event.category === 'local' || event.source === 'organiser' || /_council$/.test(event.source ?? '')
  const q = encodeURIComponent(event.title.replace(/\s+[-–|:].*$/, '').trim() || event.title)
  const has = (name: string) => resale.some(r => r.name === name)
  if (isLocal) return { primary, resale }
  // Blind "Search resale" buttons only where resale is likely to have this show (Google's Dec 2026 rater guidance: a
  // button that leads nowhere fails the visitor). Small gigs sold only through See Tickets or a venue box office are
  // rarely resold, so they get no empty searches; shows on Ticketmaster, sport, shows already on resale, and shows no
  // official seller lists any more (usually sold out: resale is the only way in) keep them.
  const resaleLikely = primary.length === 0 || isTicketmasterDestination(event.tickets_url) || event.category === 'sports' || !!event.stubhub_url || !!event.gigsberg_affiliate_url || event.resale_from != null || event.status === 'sold_out'
  if (!resaleLikely) return { primary, resale }
  if (!has('Viagogo')) resale.push({ name: 'Viagogo', bg: '#00a650', href: outLink('vg', `https://www.viagogo.co.uk/search?q=${q}`), price: 'Search resale' })
  // StubHub search when the nightly catalog import has no page for this show (11 Dec 2026). The affiliate feed is only
  // part of StubHub's UK stock (Mastodon at Brixton: on StubHub, not in the feed). stubhub.co.uk/find/s/?q= is the UK
  // site's own search (checked 11 Dec), so it goes through the same Impact template as the catalog links.
  // Football fixtures search stubhub.ie: stubhub.co.uk does not list UK league matches (18 Dec 2026, stubhubDomain.ts).
  const stubhubSite = looksLikeFootballFixture(event.category, event.title) ? 'www.stubhub.ie' : 'www.stubhub.co.uk'
  if (!has('StubHub') && !opts.noStubhubSearch) resale.push({ name: 'StubHub', bg: '#400078', href: outLink('sh', `https://${stubhubSite}/find/s/?q=${q}`), price: 'Search resale' })
  resale.push({ name: 'Vivid Seats', bg: '#02044a', href: outLink('vs', `https://www.vividseats.com/search?searchTerm=${q}`), price: 'Search resale' })
  return { primary, resale }
}

function isGigsbergUrl(url: string | null) {
  return Boolean(url && /(^|:)\/\/([^/]+\.)?gigsberg\.com(?:\/|$)/i.test(url))
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const categoryLabel: Record<string, string> = {
  concert: 'Concert', theatre: 'Theatre', comedy: 'Comedy', sports: 'Sports', family: 'Family',
}
const categoryEmoji: Record<string, string> = {
  concert: '🎵', theatre: '🎭', comedy: '😂', sports: '⚽', family: '🎠',
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Europe/London',
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  })
}
// null when the time is not known (midnight London): never show a made-up "00:00".
function fmtTime(iso: string): string | null {
  return londonTimeOrNull(iso)
}
const money = (n: number, sym: string) => `${sym}${Number.isInteger(Number(n)) ? Number(n) : Number(n).toFixed(2)}`
function fmtPrice(from: number | null, to: number | null, currency: string) {
  if (!from) return null
  const sym = currency === 'GBP' || !currency ? '£' : currency
  return to && to !== from ? `${money(from, sym)} – ${money(to, sym)}` : `From ${money(from, sym)}`
}

// ── Metadata ────────────────────────────────────────────────────────────────

/**
 * The town to show for a venue. Organiser listings outside our 40 cities sit on the nearest city page (venue.city =
 * Nottingham) but the venue is really in its own town, saved in the address as "Venue Name, Ilkeston".
 */
function venueTownFor(venue: { name: string; city: string; address?: string | null } | null | undefined, source: string | null | undefined): string | null {
  if (!venue) return null
  const prefix = `${venue.name}, `
  if (source === 'organiser' && venue.address?.startsWith(prefix) && venue.address.length > prefix.length) return venue.address.slice(prefix.length)
  return venue.city
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const event    = await getEvent(slug)
  if (!event) return { title: 'Event Not Found' }

  const venue     = event.venue
  const venueStr  = venue ? venueLabel(venue.name, venueTownFor(venue, event.source)) : null
  // The act's other UK dates, as the page lists them under "More dates" (counts toward page value, pageValue.ts).
  const metaHeadliner = event.artists.filter(a => a.is_headliner && a.artist).sort((a, b) => a.order - b.order)[0]?.artist ?? null
  const metaRelated = await getRelatedEvents(event, metaHeadliner?.id ?? null)
  const dateStr   = new Date(event.start_date).toLocaleDateString('en-GB', { timeZone: 'Europe/London',
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  })

  // Short date keeps repeat performances (same show, same venue) distinct in
  // search results instead of N identical titles.
  const shortDate = new Date(event.start_date).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London',
  })
  // Gigs in the next 30 days say "Start Time", or "Set Times" only when the listing gives act times; see src/lib/eventSeo.ts.
  const daysAway = Math.floor((Date.parse(event.start_date) - Date.now()) / 86_400_000)
  // A multi-day event's page is about the whole event (all days folded here), not just its first day.
  const metaDays = await getDayOptions(event)
  const metaTimeKind = showTimeKind({ title: event.title, start: londonTimeOrNull(event.start_date), doors: event.doors_time ? fmtTime(event.doors_time) : null, source: event.source, hasActTimes: !!event.act_times?.length })
  const title = eventSeoTitle({ title: displayTitle(metaDays.length ? multiDayStem(event.title) ?? event.title : event.title), venueStr, venueName: venue?.name ?? null, shortDate, daysAway, category: event.category, hasStart: metaTimeKind === 'start', hasActTimes: !!event.act_times?.length })

  const description = venue
    ? eventSeoDescription({
        title: displayTitle(event.title), venueName: venue.name, city: venue.city, dateStr,
        doors: event.doors_time ? fmtTime(event.doors_time) : null, start: londonTimeOrNull(event.start_date),
        support: event.details?.support ?? null,
        finish: event.finish_time ?? null, hasActTimes: !!event.act_times?.length, timeKind: metaTimeKind,
      })
    : event.description ?? `${event.title} — find tickets on TheShowFinder`

  // Branded share card (artwork + date + venue) so a pasted link says where and
  // when, not just who. Falls back to the plain artwork inside the route.
  const ogImage   = `https://www.theshowfinder.com/api/share-image/${encodeURIComponent(slug)}`
  let canonical = `https://www.theshowfinder.com/events/${slug}`

  // A package / duplicate record points at its canonical event and is kept out
  // of search so it never competes with (or thins out) the main listing.
  const grouping = await getCanonicalInfo(event.id, event)
  const isDuplicate = !!grouping.canonicalSlug && grouping.canonicalSlug !== slug
  if (isDuplicate) canonical = `https://www.theshowfinder.com/events/${grouping.canonicalSlug}`

  // Long runs list one event per performance. Only the soonest few are indexed;
  // later dates stay available to visitors but out of search (see repeatPerformances.ts).
  let earlierPerformances = 0
  if (venue?.id) {
    const venueId = venue.id
    // The listed view: folded, grouped and hidden copies are not performances.
    const { count } = await criticalRead(`event repeat count ${slug}`, db => db
      .from('listed_events_with_venue')
      .select('id', { count: 'exact', head: true })
      .eq('venue_id', venueId)
      .eq('title', event.title)
      .in('status', LIVE_EVENT_STATUSES)
      .gte('start_date', new Date().toISOString())
      .lt('start_date', event.start_date))
    earlierPerformances = count ?? 0
  }

  return {
    title,
    description,
    alternates: { canonical },
    // Pages that add nothing over the seller's own page stay on the site but out of Google's index (pageValue.ts, the
    // same rule the sitemap uses).
    ...(!eventPageIndexable({
      ...event, support: event.details?.support ?? null, age: event.details?.age ?? null,
      otherDates: metaRelated.artistEvents.length,
      venueFacts: venueHasFacts(venue, stationsNearVenue(venue).length > 0),
    }, { duplicate: isDuplicate, earlierPerformances }) ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      title:       `${title} | TheShowFinder`,
      description,
      type:        'website',
      url:         canonical,
      images: [{
        url:    ogImage,
        width:  1200,
        height: 630,
        alt:    event.title,
      }],
    },
    twitter: {
      card:        'summary_large_image',
      title:       `${title} | TheShowFinder`,
      description,
      images:      [ogImage],
    },
  }
}

// ── Page ────────────────────────────────────────────────────────────────────

export default async function EventPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const seoAlias = getEventSeoAlias(slug)
  if (seoAlias) permanentRedirect(`/events/${seoAlias}`)

  const event    = await getEvent(slug)
  if (!event) {
    // Ticketmaster renamed the show after this link was made: find it by its id tail and send the visitor on.
    const tail = slugIdTail(slug)
    if (tail) {
      const { data: found } = await criticalRead(`renamed event ${slug}`, db => db.from('events').select('slug, ticketmaster_id').like('ticketmaster_id', idTailPattern(tail)).limit(5)) as unknown as { data: Array<{ slug: string; ticketmaster_id: string | null }> | null }
      const hits = (found ?? []).filter(e => e.ticketmaster_id?.endsWith(tail) && e.slug !== slug)
      if (hits.length === 1) permanentRedirect(`/events/${hits[0].slug}`)
    }
    // A removed time slot of an attraction: send visitors and Google to its next slot rather than a 404. About 980 of
    // the 990 "not found" pages in Search Console (Nov 2026) were removed Twist Museum / Chimney Lift time slots. Only
    // where the address itself names the place (sameRunSlug): anything else could be another show or town, so a 404.
    const stem = slug.replace(/-[A-Za-z0-9_-]{8}$/, '')
    if (stem !== slug && stem.length >= 6) {
      const { data: same } = await criticalRead(`removed event ${slug}`, db => db.from('events').select('slug, title, venue:venues(name)')
        .like('slug', `${stem.replace(/[%_\\]/g, '\\$&')}-________`).in('status', LIVE_EVENT_STATUSES).gte('start_date', new Date().toISOString())
        .order('start_date', { ascending: true }).limit(200)) as unknown as { data: Array<{ slug: string; title: string; venue: { name: string } | null }> | null }
      const next = sameRunSlug(stem, same ?? [])
      if (next && next !== slug) permanentRedirect(`/events/${next}`)
    }
    notFound()
  }

  // Not a show (merch bundle, parking, glamping...) or hidden by the listings check: no page of its own.
  if (isListingAddon(event.title)) notFound()
  {
    const { data: hiddenRow } = await criticalRead(`event hidden ${slug}`, db => db.from('listing_hides').select('event_id, reason').eq('event_id', event.id).maybeSingle()) as unknown as { data: { event_id: string; reason: string | null } | null }
    if (hiddenRow) {
      // A hidden duplicate whose reason names the listing it duplicates sends visitors and Google there (301) rather
      // than a 404 (full audit, 23 Dec 2026), while that listing is live.
      const twinId = hiddenTwinId(hiddenRow.reason)
      const twin = twinId && twinId !== event.id ? await openListing(twinId, readListing) : null
      if (twin && twin.slug !== slug) permanentRedirect(`/events/${twin.slug}`)
      notFound()
    }
  }

  // Merged into another listing of the same show (src/lib/venueFamilyMerge.ts): send visitors and search engines
  // there, while that listing is still live. If it is not, this page stands on its own again.
  let keptIsOff = false   // the listing it was merged into is cancelled or postponed
  if (event.merged_into) {
    const kept = await openListing(event.merged_into, readListing)
    if (kept && kept.slug !== slug) permanentRedirect(`/events/${kept.slug}`)
    keptIsOff = ['cancelled', 'postponed'].includes((await readListing(event.merged_into))?.status ?? '')
  }

  // A show that has already happened: say so plainly and point at what is still on,
  // instead of selling tickets that no longer exist.
  if (isEventPast(event.start_date)) {
    const pastHeadliner = event.artists.filter(a => a.is_headliner && a.artist).sort((a, b) => a.order - b.order)[0]?.artist ?? null
    const supabase = createPublicClient()
    const { data: sameShow } = await supabase
      .from('listed_events_with_venue')
      .select('id, slug, title, start_date, venue_name, venue_city')
      .eq('title', event.title)
      .gte('start_date', new Date().toISOString())
      .in('status', LIVE_EVENT_STATUSES)
      .order('start_date', { ascending: true })
      .limit(6) as unknown as { data: { id: string; slug: string; title: string; start_date: string; venue_name: string | null; venue_city: string | null }[] | null }
    const { venueEvents: otherAtVenue, artistEvents: otherDates } = await getRelatedEvents(event, pastHeadliner?.id ?? null)
    const upcoming = (sameShow ?? []).length > 0
      ? (sameShow ?? []).map(e => ({ id: e.id, slug: e.slug, title: e.title, start_date: e.start_date, where: venueLabel(e.venue_name, e.venue_city) }))
      : otherDates.slice(0, 6).map(e => ({ id: e.id, slug: e.slug, title: e.title, start_date: e.startDate, where: venueLabel(e.venueName, e.venueCity) }))
    const more = upcoming.length === 0
      ? otherAtVenue.slice(0, 6).map(e => ({ id: e.id, slug: e.slug, title: e.title, start_date: e.start_date, where: event.venue ? venueLabel(event.venue.name, event.venue.city) : '' }))
      : []
    const list = upcoming.length > 0 ? upcoming : more
    return (
      <section className="max-w-3xl mx-auto px-4 sm:px-6 py-14">
        <p className="inline-block text-xs font-bold uppercase tracking-wider text-white px-3 py-1 rounded-full mb-4" style={{ backgroundColor: '#64748b' }}>This event has passed</p>
        <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 mb-3">{displayTitle(event.title)}</h1>
        <p className="text-slate-600 mb-8">
          {fmtDate(event.start_date)}{event.venue ? ` · ${venueLabel(event.venue.name, event.venue.city)}` : ''}. Tickets for this date are no longer on sale.
        </p>
        {list.length > 0 && (
          <div className="mb-8">
            <h2 className="text-lg font-extrabold text-slate-900 mb-3">{upcoming.length > 0 ? 'Upcoming dates' : 'Also coming up at this venue'}</h2>
            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-2xl bg-white">
              {list.map(e => (
                <li key={e.id}>
                  <Link href={`/events/${e.slug}`} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 px-4 py-3 hover:bg-slate-50">
                    <span className="font-semibold text-slate-900">{displayTitle(e.title)}</span>
                    <span className="text-sm text-slate-500">{fmtDate(e.start_date)}{e.where ? ` · ${e.where}` : ''}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex flex-wrap gap-3 text-sm font-semibold">
          {pastHeadliner?.slug && <Link href={`/artists/${pastHeadliner.slug}`} className="underline text-slate-700">All dates for {pastHeadliner.name} →</Link>}
          {event.venue && cityPagePath(event.venue.city) && <Link href={cityPagePath(event.venue.city) as string} className="underline text-slate-700">More in {event.venue.city} →</Link>}
          <Link href="/events" className="underline text-slate-700">Browse all events →</Link>
        </div>
      </section>
    )
  }

  // Daily Intelligence investigation, 2 Oct 2026: this used to be
  // `status === 'sold_out' || status === 'cancelled'`, which left a
  // postponed event's buy flow fully live (identical to a normal
  // on-sale show) everywhere on this page. Now the same shared
  // predicate every other call site uses (eventPools.ts).
  const isSoldOut  = ticketPurchaseDisabledStatus(event.status)
  // Narrower than isSoldOut (which also covers genuinely sold_out) —
  // gates the sections where resale/our-own-stock genuinely makes no
  // sense at all: Buy Direct, More Options (resale), Also Available.
  // A sold_out show still shows all three; a cancelled/postponed one
  // shows none of them.
  const isCancelledOrPostponed = event.status === 'cancelled' || event.status === 'postponed'
  // Taken off because it vanished from Ticketmaster with no other seller, not because anyone said it was cancelled
  // (Chris, 23 Dec 2026): say exactly that.
  const vanishedOnly = event.status === 'cancelled' && !!(event.details as Record<string, unknown> | null)?.removed_from_ticketmaster_at && !/cancel/i.test(event.title)
  const goneLabel = vanishedOnly ? 'No Longer Listed' : 'Event Cancelled'
  // Lowest face-value price we know (See Tickets feed, or Theatre Tickets Direct for London theatre).
  const ttdCheaper = event.ttd_price != null && (event.price_from == null || Number(event.ttd_price) < Number(event.price_from))
  const priceLabel = ttdCheaper ? fmtPrice(Number(event.ttd_price), null, event.currency) : fmtPrice(event.price_from, event.price_to, event.currency)
  const priceSourceLabel = ttdCheaper ? 'Theatre Tickets Direct' : event.price_source ?? null
  const imageUrl = eventImageUrl(event.image_url, event.category, event.title)
  // StubHub lists this act but not this date (André Rieu: Nottingham not on StubHub, other dates are): a StubHub search
  // would only show other dates, so it is left off (13 Dec 2026).
  const stubhubOtherDatesOnly = !event.stubhub_url && await stubhubHasOnlyOtherDates(event.title, event.start_date)
  const { primary, resale } = buildProviders(event, event.stubhub_url ? plausibleResaleFrom(await loadStubHubFrom(event.id), event.price_from) : null, { noStubhubSearch: stubhubOtherDatesOnly })
  // Sold out at Ticketmaster but Gigsberg has it: that is where we send people (and earn).
  // Sold out at Ticketmaster: lead with Gigsberg, else StubHub (13 Dec 2026: both pay the best commission). A StubHub
  // search counts too: it is the only way in for the small sold-out shows that are not in StubHub's feed.
  // Also a page made from a seller's feed (StubHub / Gigsberg / See Tickets) that the seller no longer lists: it has no
  // official seller left, so resale leads (16 Dec 2026; these used to be marked "Cancelled").
  const feedDropped = ['stubhub', 'gigsberg', 'see_tickets'].includes(event.source ?? '') && primary.length === 0
    && !isCancelledOrPostponed && !isEventPast(event.start_date)
  const soldOutGigsberg = event.status === 'sold_out' || feedDropped
    ? resale.find(r => r.name === 'Gigsberg') ?? resale.find(r => r.name === 'StubHub') ?? null
    : null
  const moreOptions = soldOutGigsberg ? resale.filter(r => r !== soldOutGigsberg) : resale
  // Last-minute resale box for shows in the next 10 days (above the set-times answer): Gigsberg and StubHub first,
  // real listings before searches, two at most.
  const daysToGo = Math.floor((new Date(event.start_date).getTime() - Date.parse(new Date().toISOString().slice(0, 10))) / 86_400_000)
  const RESALE_RANK: Record<string, number> = { Gigsberg: 0, StubHub: 1, Viagogo: 2, 'Vivid Seats': 3 }
  const lastMinute = !isCancelledOrPostponed && !isEventPast(event.start_date) && daysToGo <= 10
    ? [...resale].sort((a, b) => Number(a.price === 'Search resale') - Number(b.price === 'Search resale') || (RESALE_RANK[a.name] ?? 9) - (RESALE_RANK[b.name] ?? 9)).slice(0, 2)
    : []
  // Search buttons (Viagogo / StubHub / Vivid Seats searches) are not sellers that hold this show.
  const sellerResale = resale.filter(r => r.price !== 'Search resale')
  const sellerCount = primary.length + sellerResale.length
  const grouping = await getCanonicalInfo(event.id, event)
  const dayOptions = await getDayOptions(event)
  const daysStem = dayOptions.length ? multiDayStem(event.title) : null
  const daysConfirmed = dayOptions.length ? datesConfirmed(dayOptions) : true
  // Local events (council / tourism-board listings: Visit Bristol, Visit Leicester...) keep their listing page in
  // own_ticket_url. That is the organiser's information page, not tickets we hold, so it is never shown as
  // "Buy Direct": it gets a plain "Event details & booking" link below any real ticket sellers instead.
  // Listed by its organiser ("List your event"): their own ticket page, shown like a local listing, never as "we hold tickets".
  const isOrganiserListing = event.source === 'organiser'
  const isLocalListing = isOrganiserListing || event.category === 'local' || /_council$/.test(event.source ?? '')
  // Who listed it: named as the schema.org organizer and linked to their promoter page (crawl path for /promoters/*).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const organiserId = isOrganiserListing ? ((await criticalRead(`event organiser ${slug}`, db => (db as any).from('events').select('organiser_id').eq('id', event.id).maybeSingle() as PromiseLike<{ data: { organiser_id: string | null } | null }>)).data?.organiser_id ?? null) : null
  const organiserGroup = organiserId ? await loadOrganiserGroup({ id: organiserId }) : null
  const promoter = organiserGroup ? { name: organiserGroup.name, slug: organiserGroup.primary.slug, website: organiserGroup.primary.website } : null
  // "More from {organiser}": their other upcoming events anywhere (all venues, all towns, every account they list from).
  const organiserEvents = organiserGroup ? await loadOrganiserEvents(organiserGroup, { excludeId: event.id, limit: 9 }).catch(() => []) : []
  // Tickets through TheShowFinder (free for now): the box on the page claims them; what's left is fetched live.
  const ourTicketTypes = isOrganiserListing
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ? ((await criticalRead(`event tickets ${slug}`, db => (db as any).from('ticket_types').select('id, name, price_pence, max_per_order, sort, active, sales_start, sales_end, capacity, sold').eq('event_id', event.id).order('sort') as PromiseLike<{ data: OurTicketType[] | null }>)).data ?? [])
    : []
  // Paid tickets wait until the organiser's Stripe account can take payments (then active).
  const onSaleTypes = ourTicketTypes.filter(t => t.active)
  const hasOurTickets = ourTicketTypes.length > 0
  const ourTicketsPaid = ourTicketTypes.some(t => t.price_pence > 0)
  const ownLink = event.own_ticket_url && !isGigsbergUrl(event.own_ticket_url) ? event.own_ticket_url : null
  const ownTicketUrl = isLocalListing ? null : ownLink
  // A merged council / tourism copy's page is kept in info_links: offered only when no seller sells this show.
  const infoLink = !primary.length && !sellerResale.length && !ownTicketUrl ? (event.info_links ?? []).find(l => /^https?:\/\//.test(l.url))?.url ?? null : null
  const localListingUrl = isLocalListing ? ownLink ?? infoLink : infoLink
  // An organiser listing at no charge with nothing to book: free entry, just turn up.
  const freeEntry = isOrganiserListing && event.price_from != null && Number(event.price_from) === 0 && !hasOurTickets && !localListingUrl && primary.length === 0
  const localListingHost = localListingUrl ? (() => { try { return new URL(localListingUrl).hostname.replace(/^www\./, '') } catch { return 'the organiser' } })() : null
  // Our tickets exist but none are on sale yet (e.g. the organiser hasn't finished payouts) while the show has its own
  // official booking page: send buyers there now, and keep our tickets on the page for when they go on sale.
  const officialLinkFirst = isOrganiserListing && hasOurTickets && onSaleTypes.length === 0 && !!localListingUrl
  const highlightActive = event.gigsberg_highlighted && event.gigsberg_inventory_status === 'available' && (!event.gigsberg_highlight_until || new Date(event.gigsberg_highlight_until) > new Date())
  const headliners = event.artists
    .filter(a => a.is_headliner && a.artist)
    .sort((a, b) => a.order - b.order)

  const doorsLabel = event.doors_time ? fmtTime(event.doors_time) : null
  // What the listed time really is: the start only when we know it (src/lib/timeTruth.ts, 23 Dec 2026).
  const pageTimeKind = showTimeKind({ title: event.title, start: fmtTime(event.start_date), doors: doorsLabel, source: event.source, hasActTimes: !!event.act_times?.length })
  const pageTimeNote = timeNote(pageTimeKind, event.tickets_url ? 'Ticketmaster' : null)
  const venue = event.venue
  // Nearest rail station and Underground/tram stop (NaPTAN, straight-line): src/lib/nearestStations.ts.
  const nearStations = stationsNearVenue(venue)
  const directionsUrl = venue
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${venue.name}, ${venue.address}, ${venue.city} ${venue.postcode}`)}`
    : null
  // At a glance (Chris, 21 Dec 2026: a clear fact box at the top of every show page). Only facts we hold.
  const glance = isEventPast(event.start_date) || isCancelledOrPostponed ? [] : glanceFacts({
    start: fmtTime(event.start_date), startLabel: timeLabel(pageTimeKind), doors: doorsLabel, finish: event.finish_time ?? null,
    support: event.details?.support, age: event.details?.age,
    station: nearStations[0] ? stationLabel(nearStations[0]) : null,
    sellers: sellerCount, soldOut: event.status === 'sold_out',
  })
  const extraFacts = [
    event.details?.support?.length ? { label: 'Also on the bill', value: event.details.support.join(', ') } : null,
    event.details?.promoter ? { label: 'Promoter', value: event.details.promoter } : null,
    event.details?.age ? { label: 'Age restrictions', value: event.details.age } : null,
    event.details?.ticketLimit ? { label: 'Ticket limit', value: event.details.ticketLimit } : null,
  ].filter((f): f is { label: string; value: string } => !!f)
  const { venueEvents, artistEvents } = await getRelatedEvents(event, headliners[0]?.artist?.id ?? null)
  // Shown once: an organiser's event already listed under "More from {organiser}" is not repeated under the venue.
  const venueEventsShown = venueEvents.filter(v => !organiserEvents.some(o => o.id === v.id))
  // Featured local partners within walking distance of this venue, nearest first (paid placement; only live listings are readable).
  let placements: Placement[] = []
  let cityVenues: MainVenue[] = []
  if (venue?.city && event.status !== 'cancelled' && event.status !== 'postponed') {
    try {
      const { data } = await createPublicClient().from('local_businesses').select(PLACEMENT_COLUMNS)
        .ilike('city', venue.city).eq('package', 'featured').limit(500) as unknown as { data: Placement[] | null }
      placements = pickNearbyForPage(data ?? [], { lat: venue.lat ?? null, lng: venue.lng ?? null }, event.id)
      // The city's main venues, so each partner can also say how far it is from the other big venues nearby.
      if (placements.length > 0) cityVenues = await fetchMainVenues(createPublicClient(), venue.city)
    } catch (err) {
      console.error('[event] local placements lookup failed', err)
    }
  }
  // Every upcoming date of this same show (a tour across towns, or a long run), grouped by city in the browser.
  const SHOW_DATES_LIMIT = 150
  let showDates: ShowDate[] = []
  try {
    const { data } = await (createPublicClient() as unknown as { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: ShowDate[] | null }> })
      .rpc('show_dates', { p_event_id: event.id, p_limit: SHOW_DATES_LIMIT })
    showDates = data ?? []
  } catch (err) {
    console.error('[event] show_dates lookup failed', err)
  }
  const showAllDates = showDates.length > 1
  const cityEvents = venue?.city
    ? await fetchCityEventsAhead(createPublicClient(), {
        city: venue.city,
        days: 14,
        limit: 6,
        excludeIds: [event.id, ...venueEvents.map(e => e.id), ...artistEvents.map(e => e.id), ...organiserEvents.map(e => e.id)],
        excludeTitle: event.title,
      }).catch(() => [])
    : []
  const cityHasPage = venue?.city ? cityPagePath(venue.city) : null
  const canShare = event.status !== 'cancelled' && event.status !== 'postponed'
  // Ticketmaster sometimes lists a later "public on-sale" for a show that has long been on sale (held seats re-released); not a first sale, so no "goes on sale" banner or reminder.
  const saleDateUnreliable = (await reissuedEventIds(createPublicClient(), [event.id])).has(event.id)
  const remindable = !saleDateUnreliable && canRemind(event.onsale_date, event.status)
  const onSaleWhen = remindable ? formatShareWhen(event.onsale_date) : null
  // Artist alerts: sold-out shows get the card at the top of the tickets column (the next best thing to a ticket);
  // every other show with a headliner gets it in place of the plain newsletter box further down.
  const alertArtist = headliners[0]?.artist?.slug ? { slug: headliners[0].artist.slug, name: headliners[0].artist.name } : null
  const soldOutAlert = !!alertArtist && event.status === 'sold_out'
  const shareText = buildShareText({
    title: event.title,
    venueName: venue?.name ?? null,
    city: venue?.city ?? null,
    startISO: event.start_date,
    status: event.status,
  })
  const calendarLocation = venue ? [venue.name, venue.address, venue.city, venue.postcode].filter(Boolean).join(', ') : null
  // An organiser's stated running time (details.duration_hours) sets the calendar entry's end; otherwise 3 hours.
  const calDuration = Number((event.details as { duration_hours?: unknown } | null)?.duration_hours) || undefined
  const googleCalUrl = googleCalendarUrl({
    uid: event.slug,
    title: event.title,
    startISO: event.start_date,
    durationHours: calDuration,
    location: calendarLocation,
    description: 'Find tickets on TheShowFinder',
    url: `https://www.theshowfinder.com/events/${event.slug}`,
  })
  const faq = buildEventFaq({
    title: event.title,
    venueName: venue?.name ?? null,
    venueAddress: venue ? `${venue.address}, ${venue.postcode}` : null,
    city: venue?.city ?? null,
    dateLabel: fmtDate(event.start_date),
    startLabel: fmtTime(event.start_date),
    timeKind: pageTimeKind,
    doorsLabel,
    finishLabel: event.finish_time ?? null,
    actTimes: event.act_times ?? [],
    status: event.status,
    details: event.details,
    venueDetails: venue?.details ?? null,
    providerNames: [...primary, ...resale].map(p => p.name),
  })
  const shortWhen = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) + londonTimeSuffix(iso)

  const canonicalUrl = `https://www.theshowfinder.com/events/${event.slug}`
  // Search engines are told only what a visitor could check on this page (jsonld.ts). Somewhere to buy means a seller
  // that lists this show, or our own tickets with some left. A "Search resale" button is not a seller, nor is a Gigsberg
  // page its last check found empty. Only our own tickets are counted, so only they are ever called "in stock": a
  // seller's link says the show is listed, not that any are left.
  const nowISO = new Date().toISOString()
  const ourTicketsLeft = onSaleTypes.some(t => t.sold < t.capacity && (!t.sales_start || t.sales_start <= nowISO) && (!t.sales_end || t.sales_end > nowISO))
  const hasSeller = [...primary, ...sellerResale].some(s => s.name !== 'Gigsberg' || event.gigsberg_inventory_status !== 'no_inventory') || !!ownTicketUrl || ourTicketsLeft || (isOrganiserListing && !!localListingUrl)
  const saleOpens = saleDateUnreliable ? earliestOnSale(event.presale_start) : earliestOnSale(event.presale_start, event.public_onsale_start, event.onsale_date)
  // Taken off because it vanished from Ticketmaster, or a copy nobody sells of a listing that is off: neither "cancelled"
  // nor "going ahead" is known, so say neither.
  const eventSchema = vanishedOnly || (keptIsOff && !hasSeller) ? null : buildEventSchema({
    name:          event.title,
    url:           canonicalUrl,
    startDate:     event.start_date,
    startTimeKnown: pageTimeKind === 'start',   // a seller's single time may be the doors, a package's its arrival time
    endDate:       event.end_date,
    description:   event.description,
    image:         imageUrl,
    status:        event.status,
    venue:         event.venue ? { ...event.venue, city: venueTownFor(event.venue, event.source) ?? event.venue.city } : event.venue,
    tickets:       ourTicketsLeft ? 'in-stock' : hasSeller ? 'listed' : 'none',
    freeEntry,
    priceFrom:     event.price_from,
    priceCurrency: event.currency,
    offerUrl:      canonicalUrl,
    validFrom:     saleOpens,
    performers:    headliners.map(h => h.artist?.name).filter((n): n is string => !!n),
    organizer:     promoter ? { name: promoter.name, url: promoter.website ?? `https://www.theshowfinder.com/promoters/${promoter.slug}` }
      : event.details?.promoter ? { name: event.details.promoter } : null,
    category:      event.category,
    doorTime:      event.doors_time,
    supportActs:   event.details?.support ?? null,
    geo:           venue ? { lat: venue.lat, lng: venue.lng } : null,
  })
  const breadcrumbSchema = buildBreadcrumbSchema([
    { name: 'Home',   url: 'https://www.theshowfinder.com' },
    { name: 'Events', url: 'https://www.theshowfinder.com/events' },
    ...(event.venue && cityPagePath(event.venue.city) ? [{ name: event.venue.city, url: `https://www.theshowfinder.com${cityPagePath(event.venue.city)}` }] : []),
    { name: event.title, url: canonicalUrl },
  ])

  return (
    <>
      {isOrganiserListing && <OrganiserEventStats eventId={event.id} />}
      {event.venue && <VenueViewBeacon eventId={event.id} />}
      {eventSchema && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(eventSchema) }} />}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(breadcrumbSchema) }}
      />
      {/* ── HERO ──────────────────────────────────────────────── */}
      <section className="relative text-white overflow-hidden" style={{ backgroundColor: '#1A1A2E' }}>
        {imageUrl && (
          <>
            <Image src={imageUrl} alt={event.title} fill className="object-cover opacity-20" priority unoptimized={imageUrl.startsWith('/_next/image')} />
            <div className="absolute inset-0" style={{ background: 'linear-gradient(to top, #1A1A2E 40%, transparent)' }} />
          </>
        )}

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 md:py-20">
          {/* Breadcrumb */}
          <nav className="text-sm text-white/50 mb-6 flex flex-wrap gap-1 items-center">
            <Link href="/" className="hover:text-white transition-colors">Home</Link>
            <span className="mx-1">/</span>
            <Link href="/events" className="hover:text-white transition-colors">Events</Link>
            <span className="mx-1">/</span>
            <Link href={`/events?category=${event.category}`} className="hover:text-white transition-colors capitalize">
              {categoryLabel[event.category]}
            </Link>
          </nav>

          <div className="flex flex-wrap gap-2 mb-5">
            <span className="text-xs font-bold uppercase tracking-wider text-white px-3 py-1 rounded-full" style={{ backgroundColor: '#E8003D' }}>
              {categoryEmoji[event.category]} {categoryLabel[event.category]}
            </span>
            {event.status === 'on_sale'   && <span className="text-xs font-bold uppercase tracking-wider bg-emerald-500 text-white px-3 py-1 rounded-full">On Sale</span>}
            {event.status === 'sold_out'  && <span className="text-xs font-bold uppercase tracking-wider bg-red-600 text-white px-3 py-1 rounded-full">Sold Out</span>}
            {event.status === 'cancelled' && <span className="text-xs font-bold uppercase tracking-wider bg-red-600 text-white px-3 py-1 rounded-full">{vanishedOnly ? 'No longer listed' : 'Cancelled'}</span>}
            {event.status === 'postponed' && <span className="text-xs font-bold uppercase tracking-wider bg-orange-500 text-white px-3 py-1 rounded-full">Postponed</span>}
            {highlightActive && <span className="text-xs font-bold uppercase tracking-wider bg-emerald-500 text-white px-3 py-1 rounded-full">Tickets available via Gigsberg</span>}
          </div>

          <h1 className="text-3xl sm:text-4xl md:text-5xl font-extrabold leading-tight mb-6 max-w-3xl">
            {displayTitle(daysStem ?? event.title)}
          </h1>

          <div className="flex flex-col sm:flex-row gap-4 sm:gap-8 text-white/80 text-sm mb-8">
            <span className="flex items-center gap-2">📅 <span>{daysStem
              ? daysConfirmed
                ? `${fmtDate(dayOptions[0].start_date)} to ${fmtDate(dayOptions.filter(d => !isPass(d.title)).at(-1)?.start_date ?? dayOptions.at(-1)!.start_date)}`
                : `From ${fmtDate(event.start_date)} · ${dayOptions.length} ticket options (the seller has not confirmed each day's date)`
              : fmtDate(event.start_date)}</span></span>
            {event.venue && <span className="flex items-center gap-2">📍 <span>{venueLabel(event.venue.name, venueTownFor(event.venue, event.source))}</span></span>}
            {priceLabel && <span className="flex items-center gap-2">💷 <span className="font-bold text-white">{priceLabel}</span>{priceSourceLabel && <span className="text-white/60 text-xs">{priceSourceLabel} price{event.tickets_url && priceSourceLabel !== 'Ticketmaster' ? ' guide' : ''}</span>}</span>}
          </div>

          {/* At a glance: times, support, age limit, nearest station, sellers compared (src/lib/glanceFacts.ts). */}
          {glance.length > 0 && (
            <ul aria-label="At a glance" className="-mt-4 mb-8 flex flex-wrap gap-2 text-xs sm:text-sm">
              {glance.map(f => (
                <li key={f.text} className="flex items-center gap-1.5 rounded-full bg-white/10 ring-1 ring-white/20 px-3 py-1.5 text-white/90">
                  <span aria-hidden="true">{f.icon}</span><span>{f.text}</span>
                </li>
              ))}
            </ul>
          )}

          {/* An organiser's own poster, shown properly (Chris, 3 Dec 2026: Ulster Orchestra's artwork was invisible as the
              faint hero background). Their artwork carries the show's look and details, so it is worth the space. */}
          {isOrganiserListing && !isGenericEventImage(event.image_url) && !event.image_url?.startsWith('/event-fallbacks/') && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageUrl} alt={event.title} className="mb-8 w-full max-w-xl max-h-[420px] object-contain object-left rounded-2xl" />
          )}

          {/* Alerts right under the title (Chris, 2 Dec 2026: most sign-ups come from "Remind me" and "Follow"):
              not on sale yet, jump to the reminder form; otherwise one tap to follow the act. */}
          {remindable ? (
            <a href="#remind" className="inline-flex items-center gap-2 mb-6 rounded-full bg-white/10 ring-1 ring-white/30 px-4 py-2 text-sm font-bold text-white hover:bg-white/20">🔔 Remind me when tickets go on sale{onSaleWhen ? ` (${onSaleWhen})` : ''}</a>
          ) : alertArtist && !isCancelledOrPostponed ? (
            <div className="mb-6"><FollowButton kind="artist" slug={alertArtist.slug} name={alertArtist.name} source="event-hero" variant="dark" label={`Get ${alertArtist.name} alerts`} /></div>
          ) : null}

          {/* Primary CTA — ONE element: a button in the hero on desktop, and the same
              element pinned to the bottom of the screen on phones (so the page carries a
              single "Get Tickets" link, not a desktop copy plus a mobile copy). */}
          {!isSoldOut ? (
            <div
              data-sticky-cta
              className="fixed bottom-0 inset-x-0 z-50 bg-white border-t-2 px-4 py-3 flex items-center gap-3 shadow-2xl md:static md:inset-auto md:z-auto md:bg-transparent md:border-0 md:p-0 md:shadow-none md:block"
              style={{ borderColor: '#E8003D' }}
            >
              {/* Phones: the price and a jump to every seller (the ticket list sits right under the hero on phones). */}
              {(priceLabel || sellerCount > 1) && (
                <a href="#tickets" className="flex-1 min-w-0 md:hidden">
                  {priceLabel && <p className="text-xs text-slate-500 leading-none mb-0.5">Tickets from</p>}
                  {priceLabel && <p className="text-base font-extrabold text-slate-900 truncate">{priceLabel}</p>}
                  {sellerCount > 1 && <p className="text-xs font-bold truncate" style={{ color: '#E8003D' }}>See all {sellerCount} sellers ↓</p>}
                </a>
              )}
              {primary[0] ? (
                <TrackedTicketLink
                  href={primary[0].href}
                  provider={primary[0].name}
                  section="hero_cta"
                  context={event.slug}
                  className="flex-none text-white font-extrabold px-6 py-3.5 rounded-xl hover:opacity-90 transition-opacity min-h-[52px] flex items-center text-sm md:inline-flex md:gap-2 md:text-lg md:px-8 md:py-4 md:min-h-0 md:shadow-lg"
                  style={{ backgroundColor: '#E8003D' }}
                >
                  {primary[0].name === 'Gigsberg' ? 'View tickets on Gigsberg ↗' : 'Get Tickets ↗'}
                </TrackedTicketLink>
              ) : isOrganiserListing && (!hasOurTickets || officialLinkFirst) && localListingUrl ? (
                // Listed by its organiser with their own ticket page (Skiddle, Fatsoma...): straight there, not down the page.
                <TrackedTicketLink
                  href={localListingUrl}
                  provider={localListingHost ?? 'organiser'}
                  section="hero_cta"
                  context={event.slug}
                  className="flex-none text-white font-extrabold px-6 py-3.5 rounded-xl hover:opacity-90 transition-opacity min-h-[52px] flex items-center text-sm md:inline-flex md:gap-2 md:text-lg md:px-8 md:py-4 md:min-h-0 md:shadow-lg"
                  style={{ backgroundColor: '#E8003D' }}
                >
                  Get Tickets ↗
                </TrackedTicketLink>
              ) : (
                <a
                  href="#tickets"
                  className="flex-none text-white font-extrabold px-6 py-3.5 rounded-xl hover:opacity-90 transition-opacity min-h-[52px] flex items-center text-sm md:inline-flex md:gap-2 md:text-lg md:px-8 md:py-4 md:min-h-0 md:shadow-lg"
                  style={{ backgroundColor: '#E8003D' }}
                >
                  {hasOurTickets ? (ourTicketsPaid ? 'Get Tickets ↓' : 'Get Free Tickets ↓') : localListingUrl ? (isOrganiserListing ? 'Get Tickets ↓' : 'Event details & booking ↓') : 'Get Tickets ↗'}
                </a>
              )}
            </div>
          ) : event.status === 'cancelled' ? (
            <div className="hidden md:inline-flex items-center bg-slate-700 text-white/60 font-bold text-lg px-8 py-4 rounded-xl cursor-not-allowed">
              {goneLabel}
            </div>
          ) : event.status === 'postponed' ? (
            <div className="hidden md:inline-flex items-center bg-slate-700 text-white/60 font-bold text-lg px-8 py-4 rounded-xl cursor-not-allowed">
              Event Postponed
            </div>
          ) : resale.length > 0 ? (
            <TrackedTicketLink
              href={resale[0].href}
              provider={resale[0].name}
              section="hero_cta"
              context={event.slug}
              className="hidden md:inline-flex items-center gap-2 text-white font-extrabold text-lg px-8 py-4 rounded-xl hover:opacity-90 transition-opacity shadow-lg"
              style={{ backgroundColor: resale[0].bg }}
            >
              {resale[0].name === 'Gigsberg' ? 'Find tickets on Gigsberg ↗' : 'Find Resale Tickets ↗'}
            </TrackedTicketLink>
          ) : (
            <div className="hidden md:inline-flex items-center bg-slate-700 text-white/60 font-bold text-lg px-8 py-4 rounded-xl cursor-not-allowed">
              Sold Out
            </div>
          )}

          {/* Share / calendar */}
          {canShare && (
            <div className="mt-5 flex flex-wrap items-start gap-3">
              <ShareButton
                url={`https://www.theshowfinder.com/events/${event.slug}`}
                title={event.title}
                text={shareText}
                itemId={event.slug}
                variant="dark"
              />
              <SaveButton slug={event.slug} title={event.title} variant="dark" />
              <a
                href={`/events/${event.slug}/calendar.ics`}
                rel="nofollow"
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl border bg-white/10 border-white/30 text-white hover:bg-white/20 text-sm font-bold transition-colors"
              >
                <span aria-hidden="true">📅</span> Add to calendar
              </a>
              <a
                href={googleCalUrl}
                target="_blank"
                rel="noopener nofollow"
                className="inline-flex items-center justify-center min-h-[44px] px-3 text-sm font-semibold text-white/70 hover:text-white underline-offset-2 hover:underline"
              >
                Google Calendar
              </a>
            </div>
          )}
        </div>
      </section>

      {/* The mobile bar for live events is the hero CTA above (one element). */}
      {event.status === 'sold_out' && resale.length > 0 && (
        <div className="md:hidden fixed bottom-0 inset-x-0 z-50 bg-white border-t-2 px-4 py-3 flex items-center gap-3 shadow-2xl" style={{ borderColor: resale[0].bg }}>
          <div className="flex-1 min-w-0">
            <p className="text-xs text-slate-500 leading-none mb-0.5">Sold out</p>
            <p className="text-base font-extrabold text-slate-900 truncate">{resale[0].name === 'Gigsberg' ? 'Tickets on Gigsberg' : 'Check resale'}</p>
          </div>
          <TrackedTicketLink
            href={resale[0].href}
            provider={resale[0].name}
            section="hero_cta"
            context={event.slug}
            className="flex-none text-white font-extrabold px-6 py-3.5 rounded-xl hover:opacity-90 transition-opacity min-h-[52px] flex items-center text-sm"
            style={{ backgroundColor: resale[0].bg }}
          >
            {resale[0].name === 'Gigsberg' ? 'Find tickets ↗' : 'Find Resale ↗'}
          </TrackedTicketLink>
        </div>
      )}

      {/* ── MAIN CONTENT ──────────────────────────────────────── */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 pb-28 md:pb-10" style={{ backgroundColor: '#F5F5F0' }}>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">

          {/* Left */}
          <div className="lg:col-span-2 space-y-10">
            {/* Featured local partners at the top of the page, beside the ticket buttons, so they are seen without
                scrolling (the sticky ticket column is taller than the screen, so its bottom was only reached at the end
                of the page). On phones this follows straight after the ticket buttons. */}
            {venue?.city && placements.length > 0 && (
              <BeforeTheShow
                businesses={placements}
                city={venue.city}
                eventId={event.id}
                venue={{ name: venue.name, lat: venue.lat ?? null, lng: venue.lng ?? null }}
                otherVenues={cityVenues}
                wide
              />
            )}

            {event.description && (
              <div>
                <h2 className="text-xl font-extrabold text-slate-900 mb-3">About this event</h2>
                <p className="text-slate-600 leading-relaxed whitespace-pre-line">{event.description}</p>
              </div>
            )}

            {headliners.length > 0 && (
              <div>
                <h2 className="text-xl font-extrabold text-slate-900 mb-4">
                  {headliners.length === 1 ? 'Artist' : 'Artists'}
                </h2>
                <div className="flex flex-wrap gap-3">
                  {headliners.map(({ artist }) => artist && (
                    artist.slug ? (
                      <Link
                        key={artist.id}
                        href={`/artists/${artist.slug}`}
                        className="group flex items-center gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-sm hover:border-slate-400 hover:shadow-md transition"
                      >
                        <div className="w-10 h-10 rounded-full flex items-center justify-center text-lg font-extrabold text-white overflow-hidden" style={{ backgroundColor: '#E8003D' }}>
                          {artistPhotoUrl(artist.name, artist.image_url) ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={artistPhotoUrl(artist.name, artist.image_url) ?? ''} alt={artist.name} className="h-full w-full object-cover object-top" />
                          ) : artist.name[0]}
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 text-sm group-hover:text-red-600 transition-colors">{artist.name}</p>
                          <p className="text-xs text-slate-500">{artist.genre ? `${artist.genre} · ` : ''}All dates &amp; info →</p>
                        </div>
                      </Link>
                    ) : (
                      <div key={artist.id} className="flex items-center gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-sm">
                        <div className="w-10 h-10 rounded-full flex items-center justify-center text-lg font-extrabold text-white" style={{ backgroundColor: '#E8003D' }}>
                          {artist.name[0]}
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 text-sm">{artist.name}</p>
                          {artist.genre && <p className="text-xs text-slate-500">{artist.genre}</p>}
                        </div>
                      </div>
                    )
                  ))}
                </div>
              </div>
            )}

            <div>
              <h2 className="text-xl font-extrabold text-slate-900 mb-4">Event details</h2>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <dt className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Date</dt>
                  <dd className="font-semibold text-slate-800">{fmtDate(event.start_date)}</dd>
                </div>
                {fmtTime(event.start_date) && (
                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <dt className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">{pageTimeKind === 'start' ? 'Start time' : timeLabel(pageTimeKind)}</dt>
                    <dd className="font-semibold text-slate-800">{fmtTime(event.start_date)}</dd>
                    {pageTimeNote && <dd className="text-xs text-slate-500 mt-1 leading-snug">{pageTimeNote}</dd>}
                  </div>
                )}
                {event.doors_time && (
                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <dt className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Doors open</dt>
                    <dd className="font-semibold text-slate-800">{fmtTime(event.doors_time)}</dd>
                  </div>
                )}
                {event.finish_time && (
                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <dt className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Finishes by</dt>
                    <dd className="font-semibold text-slate-800">{event.finish_time}</dd>
                  </div>
                )}
                {!!event.act_times?.length && (
                  <div className="bg-white border border-slate-200 rounded-xl p-4 sm:col-span-2">
                    <dt className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Set times (from the listing)</dt>
                    <dd className="text-sm font-semibold text-slate-800">{event.act_times.map(a => `${a.act} ${a.time}`).join(' · ')}</dd>
                  </div>
                )}
                {extraFacts.map(f => (
                  <div key={f.label} className="bg-white border border-slate-200 rounded-xl p-4 sm:col-span-2">
                    <dt className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">{f.label}</dt>
                    <dd className="text-sm font-semibold text-slate-800">{f.value}</dd>
                  </div>
                ))}
                {event.venue && (
                  <div className="bg-white border border-slate-200 rounded-xl p-4 sm:col-span-2">
                    <dt className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Venue</dt>
                    <dd className="font-semibold text-slate-800">
                      {event.venue.slug ? (
                        <Link href={`/venues/${event.venue.slug}`} className="hover:underline" style={{ color: '#1A1A2E' }}>
                          {event.venue.name}
                        </Link>
                      ) : event.venue.name}
                    </dd>
                    <dd className="text-sm text-slate-500 mt-0.5">
                      {event.venue.address}, {event.venue.city}, {event.venue.postcode}
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            {(directionsUrl || nearStations.length > 0 || cleanVenueNote(venue?.details?.parking) || cleanVenueNote(venue?.details?.accessibleSeating) || cleanBoxOffice(venue?.details?.boxOffice) || event.details?.seatmapUrl) && (
              <div>
                <h2 className="text-xl font-extrabold text-slate-900 mb-4">Getting there &amp; venue info</h2>
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-sm text-slate-600 leading-relaxed">
                  {venue && (
                    <p>
                      <span className="font-semibold text-slate-800">{venue.name}</span>, {venue.address}, {venue.city} {venue.postcode}.
                    </p>
                  )}
                  {nearStations.length > 0 && (
                    <p><span className="font-semibold text-slate-800">Nearest {nearStations.length > 1 ? 'stations' : 'station'}: </span>{nearStations.map(stationLabel).join(' · ')}<span className="text-slate-400"> (straight-line distance)</span></p>
                  )}
                  {cleanVenueNote(venue?.details?.parking) && <p><span className="font-semibold text-slate-800">Parking: </span>{cleanVenueNote(venue?.details?.parking)}</p>}
                  {(cleanVenueNote(event.details?.accessibility) || cleanVenueNote(venue?.details?.accessibleSeating)) && (
                    <p><span className="font-semibold text-slate-800">Accessibility: </span>{[cleanVenueNote(event.details?.accessibility), cleanVenueNote(venue?.details?.accessibleSeating)].filter(Boolean).join(' ')}</p>
                  )}
                  {venue?.details?.generalRule && <p><span className="font-semibold text-slate-800">Venue rules: </span>{venue.details.generalRule}</p>}
                  {cleanBoxOffice(venue?.details?.boxOffice) && <p><span className="font-semibold text-slate-800">Box office: </span>{cleanBoxOffice(venue?.details?.boxOffice)}</p>}
                  <div className="flex flex-wrap gap-4 pt-1 font-semibold">
                    {directionsUrl && <a href={directionsUrl} target="_blank" rel="noopener nofollow" style={{ color: '#E8003D' }}>Get directions →</a>}
                    {event.details?.seatmapUrl && <a href={event.details.seatmapUrl} target="_blank" rel="noopener nofollow" style={{ color: '#E8003D' }}>View seating map →</a>}
                  </div>
                </div>
              </div>
            )}

            {/* Last-minute resale, right above the set-times answer (Chris, 17 Dec 2026). "X set times" searches are our
                biggest Google source and land here in the days before a show, when resale is often the only way in.
                Gigsberg and StubHub pay the best commission. */}
            {lastMinute.length > 0 && (
              <div className="rounded-2xl p-5 sm:p-6" style={{ backgroundColor: '#1a1f6e' }}>
                <p className="text-xs font-extrabold uppercase tracking-widest mb-1" style={{ color: '#FFD23F' }}>{daysToGo <= 0 ? 'Tonight' : daysToGo === 1 ? 'Tomorrow' : `In ${daysToGo} days`}</p>
                <h2 className="text-xl font-extrabold text-white">Still need tickets?</h2>
                <p className="text-sm text-white/70 mt-1 mb-4">Fans are selling tickets for {event.title}. Prices are set by sellers and may be above face value.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {lastMinute.map(r => (
                    <TrackedTicketLink
                      key={r.name}
                      href={r.href}
                      provider={r.name}
                      section="last_minute"
                      context={event.slug}
                      className="flex items-center justify-between rounded-xl px-5 py-4 text-white hover:opacity-90 transition-opacity min-h-[60px] ring-1 ring-white/20"
                      style={{ backgroundColor: r.bg }}
                    >
                      <div>
                        <p className="font-extrabold text-base leading-none">{r.name}</p>
                        <p className="text-xs mt-0.5 opacity-80">{r.price && r.price !== 'Search resale' ? r.price : r.price === 'Search resale' ? 'Search resale tickets' : 'Resale tickets'}</p>
                      </div>
                      <span className="text-xl ml-3" aria-hidden="true">→</span>
                    </TrackedTicketLink>
                  ))}
                </div>
              </div>
            )}

            {faq.length > 0 && (
              <div>
                <h2 className="text-xl font-extrabold text-slate-900 mb-4">Good to know</h2>
                <div className="space-y-5">
                  {faq.map(item => (
                    <div key={item.q}>
                      <h3 className="font-bold text-slate-900 mb-1">{item.q}</h3>
                      <p className="text-slate-600 leading-relaxed">{item.a}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {showAllDates && <ShowDatesList dates={showDates} currentId={event.id} truncated={showDates.length >= SHOW_DATES_LIMIT} />}

            {!showAllDates && artistEvents.length > 0 && (
              <div>
                <div className="flex items-baseline justify-between gap-4 mb-4">
                  <h2 className="text-xl font-extrabold text-slate-900">
                    {headliners[0]?.artist ? `More ${headliners[0].artist.name} dates` : 'More dates'}
                  </h2>
                  {headliners[0]?.artist?.slug && (
                    <Link href={`/artists/${headliners[0].artist.slug}`} className="text-sm font-semibold underline text-slate-600 whitespace-nowrap">See all dates →</Link>
                  )}
                </div>
                <ul className="divide-y divide-slate-100 bg-white border border-slate-200 rounded-xl">
                  {artistEvents.map(e => (
                    <li key={e.id}>
                      <Link href={`/events/${e.slug}`} className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-slate-50">
                        <span className="font-semibold text-slate-800 text-sm">{e.venueName ?? e.title}{e.venueCity ? `, ${e.venueCity}` : ''}</span>
                        <span className="text-sm text-slate-500 whitespace-nowrap">{shortWhen(e.startDate)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {promoter && organiserEvents.length > 0 && (
              <div>
                <div className="flex items-baseline justify-between gap-4 mb-4">
                  <h2 className="text-xl font-extrabold text-slate-900">
                    More from <Link href={`/promoters/${promoter.slug}`} className="hover:underline">{promoter.name}</Link>
                  </h2>
                  {organiserEvents.length > 8 && (
                    <Link href={`/promoters/${promoter.slug}`} className="text-sm font-semibold underline text-slate-600 whitespace-nowrap">See all {organiserGroup?.upcoming ?? ''} events →</Link>
                  )}
                </div>
                <ul className="divide-y divide-slate-100 bg-white border border-slate-200 rounded-xl">
                  {organiserEvents.slice(0, 8).map(e => (
                    <li key={e.id}>
                      <Link href={`/events/${e.slug}`} className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-slate-50">
                        <span className="min-w-0">
                          <span className="block font-semibold text-slate-800 text-sm truncate">{e.title}</span>
                          {e.venue?.name && <span className="block text-xs text-slate-500 truncate">{e.venue.name}{e.venue.city ? `, ${e.venue.city}` : ''}</span>}
                        </span>
                        <span className="text-sm text-slate-500 whitespace-nowrap">{shortWhen(e.start_date)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                {organiserEvents.length <= 8 && (
                  <p className="mt-3 text-sm font-semibold"><Link href={`/promoters/${promoter.slug}`} style={{ color: '#E8003D' }}>All {promoter.name} events →</Link></p>
                )}
              </div>
            )}

            {venue && venueEventsShown.length > 0 && (
              <div>
                <h2 className="text-xl font-extrabold text-slate-900 mb-4">
                  More at {venue.slug ? <Link href={`/venues/${venue.slug}`} className="hover:underline">{venue.name}</Link> : venue.name}
                </h2>
                <ul className="divide-y divide-slate-100 bg-white border border-slate-200 rounded-xl">
                  {venueEventsShown.map(e => (
                    <li key={e.id}>
                      <Link href={`/events/${e.slug}`} className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-slate-50">
                        <span className="font-semibold text-slate-800 text-sm">{e.title}</span>
                        <span className="text-sm text-slate-500 whitespace-nowrap">{shortWhen(e.start_date)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {venue && cityEvents.length >= 3 && (
              <div>
                <h2 className="text-xl font-extrabold text-slate-900 mb-4">
                  More in {venue.city} over the next two weeks
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  {cityEvents.map(e => <EventCard key={e.id} event={e} />)}
                </div>
                {cityHasPage && (
                  <div className="flex flex-wrap gap-x-6 gap-y-2 mt-5 text-sm font-semibold">
                    <Link href={`/cities/${encodeURIComponent(venue.city)}/this-weekend`} style={{ color: '#E8003D' }}>
                      Everything on this weekend in {venue.city} →
                    </Link>
                    <Link href={`/cities/${encodeURIComponent(venue.city)}/this-week`} style={{ color: '#E8003D' }}>
                      Everything on this week in {venue.city} →
                    </Link>
                  </div>
                )}
              </div>
            )}

            <SetBrowseCity city={venue?.city} />
            {venue?.city && (
              <ArtistsInCity city={venue.city} excludeArtistIds={headliners.map(h => h.artist?.id).filter((id): id is string => !!id)} />
            )}
            <SimilarArtists
              genre={headliners[0]?.artist?.genre ?? null}
              excludeArtistIds={headliners.map(h => h.artist?.id).filter((id): id is string => !!id)}
            />

            {alertArtist && !soldOutAlert ? (
              <ArtistAlertCard slug={alertArtist.slug} name={alertArtist.name} source="event" />
            ) : !alertArtist ? (
              <NewsletterInline
                source="event"
                subject={event.title}
              />
            ) : null}
          </div>

          {/* Right: tickets ─────────────────────────────────────── */}
          <div id="tickets" className="order-first lg:order-none space-y-5 lg:sticky lg:top-28 self-start scroll-mt-28">
            {soldOutAlert && alertArtist && (
              <ArtistAlertCard
                slug={alertArtist.slug}
                name={alertArtist.name}
                source="event-sold-out"
                {...artistAlertCopy(alertArtist.name, { soldOut: true })}
              />
            )}

            {remindable && (
              <div id="remind" className="scroll-mt-28">
              <EventReminder
                slug={event.slug}
                heading="Not on sale yet? Get an email before it is"
                blurb={`Tickets go on sale ${onSaleWhen ?? 'soon'}. Popular shows can sell out in minutes: we'll email you the day before and again the moment they go on sale.`}
              />
              </div>
            )}

            {/* Buy Direct — our own listing, shown above the standard provider sections */}
            {ownTicketUrl && !isCancelledOrPostponed && (
              <div className="relative bg-white border-2 rounded-2xl p-5 pt-6 shadow-sm" style={{ borderColor: '#E8003D' }}>
                <span
                  className="absolute -top-3 left-5 text-[10px] font-extrabold uppercase tracking-widest text-white px-3 py-1 rounded-full"
                  style={{ backgroundColor: '#E8003D' }}
                >
                  Direct
                </span>
                <h3 className="text-xs font-extrabold uppercase tracking-widest mb-1" style={{ color: '#E8003D' }}>
                  Buy Direct
                </h3>
                <p className="text-xs text-slate-400 mb-4">We hold tickets for this event</p>
                <TrackedTicketLink
                  href={monetisedOwnLink(ownTicketUrl, `evt-${event.slug}`) ?? ownTicketUrl}
                  provider="TheShowFinder Direct"
                  section="buy_direct"
                  context={event.slug}
                  className="flex items-center justify-center font-extrabold text-white rounded-xl px-5 py-4 hover:opacity-90 transition-opacity min-h-[56px] mb-3"
                  style={{ backgroundColor: '#E8003D' }}
                >
                  Buy Direct →
                </TrackedTicketLink>
                <div className="flex justify-center">
                  <CopyLinkButton
                    link={`https://theshowfinder.com/go/${event.slug}`}
                    label="Copy shareable link"
                  />
                </div>
              </div>
            )}

            {/* Primary tickets */}
            {soldOutGigsberg ? (
              <div className="bg-white border-2 rounded-2xl p-5 shadow-sm" style={{ borderColor: '#1a1f6e' }}>
                <p className="text-xs font-extrabold uppercase tracking-widest text-red-600 mb-1">{event.status === 'sold_out' && event.tickets_url ? 'Sold out at Ticketmaster' : event.status === 'sold_out' ? 'Sold out' : 'Tickets on resale'}</p>
                <p className="font-extrabold text-slate-900 text-lg leading-snug mb-4">
                  {soldOutGigsberg.name === 'StubHub'
                    ? (soldOutGigsberg.price === 'Search resale' ? 'Look for resale tickets on StubHub' : 'Tickets are still available on StubHub')
                    : event.gigsberg_inventory_status === 'available' ? 'Tickets are still available on Gigsberg' : 'Check ticket availability on Gigsberg'}
                </p>
                <TrackedTicketLink
                  href={soldOutGigsberg.href}
                  provider={soldOutGigsberg.name}
                  section="primary"
                  context={event.slug}
                  className="flex items-center justify-between text-white rounded-xl px-5 py-4 hover:opacity-90 transition-opacity min-h-[60px]"
                  style={{ backgroundColor: soldOutGigsberg.bg }}
                >
                  <div>
                    <p className="font-extrabold text-base leading-none">{soldOutGigsberg.name}{soldOutGigsberg.price && soldOutGigsberg.price !== 'Search resale' ? ` · ${soldOutGigsberg.price}` : ''}</p>
                    <p className="text-xs mt-0.5 opacity-70">Resale marketplace</p>
                  </div>
                  <span className="text-xl ml-3">→</span>
                </TrackedTicketLink>
                <p className="text-xs text-slate-400 mt-3 leading-relaxed">Resale tickets may be priced above face value. Always check the seller&apos;s terms.</p>
              </div>
            ) : isSoldOut ? (
              <div className="bg-slate-100 border border-slate-200 rounded-2xl p-6 text-center">
                <p className="text-4xl mb-3">😔</p>
                <p className="font-bold text-slate-700 text-lg">
                  {event.status === 'cancelled'  ? goneLabel
                    : event.status === 'postponed' ? 'Event Postponed'
                    : 'Sold Out'}
                </p>
                <p className="text-slate-500 text-sm mt-2">Check below for resale options</p>
              </div>
            ) : primary.length === 0 && (localListingUrl || hasOurTickets) ? null : (
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
                <h3 className="text-xs font-extrabold uppercase tracking-widest text-slate-400 mb-4">{primary.length === 0 ? 'Tickets' : event.tickets_url ? 'Official Tickets' : 'Ticket Marketplace'}</h3>
                {primary.length === 0 && freeEntry && (
                  // Listed by its organiser as free entry, no ticket needed (23 Dec 2026).
                  <p className="text-sm text-slate-700 leading-relaxed"><span className="font-extrabold text-emerald-700">Free entry, no ticket needed.</span> Just turn up{venue?.name ? ` at ${venue.name}` : ''}.</p>
                )}
                {primary.length === 0 && !freeEntry && (
                  // Say so plainly instead of an empty box (Chris, 18 Dec 2026: factual, no dead ends).
                  <p className="text-sm text-slate-600 leading-relaxed">
                    None of the ticket sellers we check is selling tickets for this show right now. It may have sold out{moreOptions.length > 0 ? ': resale options are below' : ''}. {event.venue?.website ? (
                      <>Check <a href={event.venue.website} target="_blank" rel="noopener nofollow" className="font-semibold text-indigo-600 underline">{event.venue.name}&apos;s own website</a> for returns or door sales.</>
                    ) : <>Check the venue&apos;s own website for returns or door sales.</>}
                  </p>
                )}
                <div className="flex flex-col gap-3">
                  {primary.map(({ name, tagline, bg, href }) => (
                    <div key={name}>
                      <TrackedTicketLink
                        href={href}
                        provider={name}
                        section="primary"
                        context={event.slug}
                        className="flex items-center justify-between text-white rounded-xl px-5 py-4 hover:opacity-90 transition-opacity min-h-[60px]"
                        style={{ backgroundColor: bg }}
                      >
                        <div>
                          <p className="font-extrabold text-base leading-none">{name}</p>
                          <p className="text-xs mt-0.5 opacity-70">{tagline}</p>
                        </div>
                        <span className="text-xl ml-3">→</span>
                      </TrackedTicketLink>
                    </div>
                  ))}
                </div>
                {(event.price_source || event.resale_from) && (
                  <p className="text-xs text-slate-400 mt-3 leading-relaxed">
                    Prices shown come from {[event.price_source, event.resale_from ? event.resale_source ?? 'Gigsberg' : null].filter(Boolean).join(' and ')}{event.price_checked_at ? `, checked ${new Date(event.price_checked_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' })}` : ''}. Prices can change; the seller shows the final price before you pay.
                  </p>
                )}
              </div>
            )}

            {/* Additional ticket marketplaces — Ticketmaster stays primary
                whenever it exists; Gigsberg and other providers appear below
                as clearly separated alternatives. */}
            {!isCancelledOrPostponed && moreOptions.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
              <h3 className="text-xs font-extrabold uppercase tracking-widest text-slate-400 mb-1">Resale &amp; more options</h3>
              <p className="text-xs text-slate-400 mb-4">Fan-to-fan resale and other ticket sites</p>
              <div className="grid grid-cols-2 gap-3">
                {moreOptions.map(({ name, bg, href, price }: { name: string; bg: string; href: string; price?: string }) => (
                  name === 'Gigsberg' ? (
                    // Gigsberg gets a full-width priced row like the official sellers: often the only place left, and
                    // the best-paying seller for the site.
                    <TrackedTicketLink
                      key={name}
                      href={href}
                      provider={name}
                      section="more_options"
                      context={event.slug}
                      className="col-span-2 flex items-center justify-between text-white rounded-xl px-5 py-4 hover:opacity-90 transition-opacity min-h-[60px]"
                      style={{ backgroundColor: bg }}
                    >
                      <div>
                        <p className="font-extrabold text-base leading-none">Gigsberg</p>
                        <p className="text-xs mt-0.5 opacity-80">Resale{price ? ` · ${price}` : ''}{event.gigsberg_inventory_status === 'available' ? ' · tickets listed now' : ''}</p>
                      </div>
                      <span className="text-xl ml-3">→</span>
                    </TrackedTicketLink>
                  ) : (
                    <TrackedTicketLink
                      key={name}
                      href={href}
                      provider={name}
                      section="more_options"
                      context={event.slug}
                      className="flex flex-col items-center justify-center font-bold text-sm text-white rounded-xl py-3 hover:opacity-90 transition-opacity min-h-[48px]"
                      style={{ backgroundColor: bg }}
                    >
                      <span>{name}</span>
                      {price && <span className="text-[11px] font-semibold opacity-80">{price}</span>}
                    </TrackedTicketLink>
                  )
                ))}
              </div>
              <p className="text-xs text-slate-400 mt-4 leading-relaxed">
                Resale tickets may be priced above face value. Always check the seller&apos;s terms.
              </p>
            </div>
            )}

            {/* Free tickets through TheShowFinder: claim here, QR tickets by email. */}
            {hasOurTickets && !isCancelledOrPostponed && !isEventPast(event.start_date) && (
              onSaleTypes.length > 0
                ? <ClaimTickets eventTitle={event.title} types={onSaleTypes.map(t => ({ id: t.id, name: t.name, maxPerOrder: t.max_per_order, pricePence: t.price_pence, salesEnd: t.sales_end }))} />
                : officialLinkFirst ? null
                : <div id="tickets" className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm"><h3 className="text-xs font-extrabold uppercase tracking-widest text-slate-400 mb-1">Tickets</h3><p className="text-sm text-slate-600">Tickets go on sale here soon.</p></div>
            )}

            {/* Local listing (council / tourism board): the organiser's page for times, prices and booking. */}
            {localListingUrl && !isCancelledOrPostponed && (
              <div id={officialLinkFirst ? 'tickets' : undefined} className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
                <h3 className="text-xs font-extrabold uppercase tracking-widest text-slate-400 mb-1">{isOrganiserListing ? 'Tickets' : <>Event details &amp; booking</>}</h3>
                <p className="text-xs text-slate-400 mb-4">{isOrganiserListing ? `Sold by the organiser on ${localListingHost}.` : `Listed by ${localListingHost}. Times, prices and how to book are on their page.`}</p>
                {promoter && <p className="text-xs text-slate-500 -mt-3 mb-4">Listed by <a href={`/promoters/${promoter.slug}`} className="font-bold underline">{promoter.name}</a>{organiserEvents.length > 0 ? <> · <a href={`/promoters/${promoter.slug}`} className="underline">More events from {promoter.name}</a></> : null}</p>}
                <TrackedTicketLink
                  href={monetisedOwnLink(localListingUrl, `evt-${event.slug}`) ?? localListingUrl}
                  provider={`Local listing (${localListingHost})`}
                  section="also_available"
                  context={event.slug}
                  className="flex items-center justify-between rounded-xl px-5 py-4 border-2 border-slate-900 text-slate-900 font-extrabold hover:bg-slate-50 transition-colors min-h-[56px]"
                >
                  <span>{isOrganiserListing ? `Get tickets on ${localListingHost}` : `Open on ${localListingHost}`}</span>
                  <span className="text-xl ml-3">↗</span>
                </TrackedTicketLink>
              </div>
            )}

            {/* Multi-day event: each day's tickets (and any pass), folded onto this page. */}
            {!isCancelledOrPostponed && dayOptions.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
              <h3 className="text-xs font-extrabold uppercase tracking-widest text-slate-400 mb-1">Tickets By Day</h3>
              <p className="text-xs text-slate-400 mb-4">{daysConfirmed ? 'Each day is sold separately:' : 'Each day is sold separately. The seller lists every day under the first date, so check the day on the ticket page:'}</p>
              <div className="flex flex-col gap-2">
                {dayOptions.map(d => {
                  const link = d.tickets_url ? { href: ticketmasterOutLink(d.tickets_url, `evt-${d.slug}`), provider: 'Ticketmaster', bg: '#026CDF' }
                    : d.see_tickets_affiliate_url ? { href: outLink('st', d.see_tickets_affiliate_url, `evt-${d.slug}`), provider: 'See Tickets', bg: '#E4022D' }
                    : d.gigsberg_affiliate_url ? { href: outLink('gb', d.gigsberg_affiliate_url), provider: 'Gigsberg', bg: '#1a1f6e' }
                    : null
                  const label = multiDayLabel(d.title)
                  return (
                    <div key={d.id} className="flex items-center justify-between gap-3 border border-slate-100 rounded-xl px-4 py-3">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 text-sm leading-snug">{label}</p>
                        {daysConfirmed && <p className="text-xs text-slate-500">{fmtDate(d.start_date)}</p>}
                      </div>
                      {link ? (
                        <TrackedTicketLink href={link.href} provider={link.provider} section="primary" context={event.slug}
                          className="shrink-0 text-white text-xs font-bold rounded-lg px-3 py-2 hover:opacity-90" style={{ backgroundColor: link.bg }}>
                          {link.provider} →
                        </TrackedTicketLink>
                      ) : <span className="shrink-0 text-xs text-slate-400">Not on sale</span>}
                    </div>
                  )
                })}
              </div>
            </div>
            )}

            {/* Package / extra-session ticket links merged into this canonical event. */}
            {!isCancelledOrPostponed && grouping.offers.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
              <h3 className="text-xs font-extrabold uppercase tracking-widest text-slate-400 mb-1">Choose Your Ticket Type</h3>
              <p className="text-xs text-slate-400 mb-4">Standard tickets are above. Premium, lounge and VIP options for this same event:</p>
              <div className="grid grid-cols-2 gap-3">
                {grouping.offers.map(o => {
                  const href = o.kind === 'see_tickets'
                    ? outLink('st', o.url, `evt-${event.slug}`)
                    : o.kind === 'gigsberg'
                      ? outLink('gb', o.url)
                      : ticketmasterOutLink(o.url, `evt-${o.fromSlug}`)
                  const bg = o.kind === 'see_tickets' ? '#E4022D' : o.kind === 'gigsberg' ? '#1a1f6e' : '#026CDF'
                  return (
                    <TrackedTicketLink
                      key={o.key}
                      href={href}
                      provider={o.kind === 'see_tickets' ? 'See Tickets' : o.kind === 'gigsberg' ? 'Gigsberg' : 'Ticketmaster'}
                      section="more_options"
                      context={event.slug}
                      className="flex items-center justify-center text-center font-bold text-sm text-white rounded-xl px-2 py-3.5 hover:opacity-90 transition-opacity min-h-[48px]"
                      style={{ backgroundColor: bg }}
                    >
                      {o.label}
                    </TrackedTicketLink>
                  )
                })}
              </div>
            </div>
            )}

            {/* Staying over: an Expedia hotel search near the venue for the night of the show (Expedia Group affiliate). */}
            {venue?.name && !isCancelledOrPostponed && new Date(event.start_date).getTime() > Date.now() && (
              <TrackedTicketLink
                href={outLink('ex', expediaHotelSearchUrl(venue.name, venue.city ?? null, event.start_date))}
                provider="Expedia"
                section="also_available"
                context={event.slug}
                className="flex items-center justify-between rounded-2xl px-5 py-4 text-white hover:opacity-90 transition-opacity min-h-[60px] shadow-sm"
                style={{ backgroundColor: '#191e3b' }}
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-widest" style={{ color: '#fddb32' }}>Staying over?</p>
                  <p className="font-extrabold leading-snug truncate">Hotels near {venue.name}</p>
                  <p className="text-xs opacity-80">On Expedia · the night of the show</p>
                </div>
                <span className="text-xl ml-3">→</span>
              </TrackedTicketLink>
            )}

            {event.tags && event.tags.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {event.tags.map(tag => (
                  <span key={tag} className="text-xs bg-slate-100 text-slate-600 px-3 py-1.5 rounded-full font-medium">
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
