import { dropDuplicateEvents } from '@/lib/listedEvents'
import SetBrowseCity from '@/components/browse/SetBrowseCity'
import { artistPageTitle, tourYearSpan } from '@/lib/artistTitle'
import { cache } from 'react'
import { CityFirstDates, CityNextShowButton } from '@/components/browse/CityFirstDates'
import { notFound, redirect, permanentRedirect } from 'next/navigation'
import { after } from 'next/server'
import Link from 'next/link'
import type { Metadata } from 'next'
import { createPublicClient } from '@/lib/supabase/public'
import type { Artist, Tour, TourDate } from '@/lib/types/database'
import { ticketmasterOutLink, outLink } from '@/lib/affiliate'
import { CopyLinkButton } from '@/components/CopyLinkButton'
import { TrackedTicketLink } from '@/components/TrackedTicketLink'
import { jsonLdScript, buildBreadcrumbSchema, fallbackEventDescription, earliestOnSale, SITE_IMAGE_URL } from '@/lib/jsonld'
import { isBareProviderHomepage } from '@/lib/intelligence'
import { getArtistSeoAlias } from '@/lib/seoAliases'
import ArtistAlertCard from '@/components/ArtistAlertCard'
import { artistAlertCopy } from '@/lib/artistAlertCopy'
import FollowButton from '@/components/FollowButton'
import ShareButton from '@/components/ShareButton'
import CalendarSubscribe from '@/components/CalendarSubscribe'
import { ArtistsInCity, SimilarArtists } from '@/components/RelatedArtists'
import { buildArtistShareText } from '@/lib/shareText'
import type { ArtistSocialLinks } from '@/lib/artistEnrich'
import { createAdminClient } from '@/lib/supabase/admin'
import { enrichArtist } from '@/lib/artistEnrichRun'
import { LIVE_EVENT_STATUSES } from '@/lib/eventPools'
import { fallbackEventImage, artistPhotoUrl, teamImageFor } from '@/lib/eventImages'
import { withDbRetry } from '@/lib/dbResult'
import { criticalRead } from '@/lib/criticalRead'
import {
  toArtistEventRows, shouldIndexArtistPage, artistMetaDescription, buildArtistSummary, fallbackGenreLabel, dominantArtistCategory,
  type ArtistEventLink, type ArtistEventRow, artistTourSummary,
} from '@/lib/artistEvents'


// The artist page, shared by /artists/<slug> and /artists/<slug>/in/<city> (opened from a city:
// that city's dates first and the top "Get tickets" button on that city's show).


// Upcoming events this artist is linked to (event_artists -> events). This is
// the real source of an artist's dates; tours/tour_dates only exist for a
// couple of hand-curated artists. Cached per request so generateMetadata and
// the page share one query.
// Dates decide whether the page is indexed: a failed lookup throws (criticalRead), it never counts as "no dates".
const getArtistUpcomingEvents = cache((artistId: string): Promise<ArtistEventRow[]> => criticalRead(`artist events ${artistId}`, async supabase => {
  const { data } = await supabase
    .from('event_artists')
    .select('events!inner(id, slug, title, start_date, status, category, presale_start, public_onsale_start, onsale_date, price_from, resale_from, gigsberg_affiliate_url, gigsberg_inventory_status, venue:venues(name, city))')
    .eq('artist_id', artistId)
    .gte('events.start_date', new Date().toISOString())
    .in('events.status', LIVE_EVENT_STATUSES)
    .limit(200) as unknown as { data: ArtistEventLink[] | null }
  // Package / duplicate records are not separate tour dates.
  return dropDuplicateEvents(supabase, toArtistEventRows(data))
}))

const getArtistTourDateCount = cache((artistId: string): Promise<number> => criticalRead(`artist tour dates ${artistId}`, async supabase => {
  const { data: tours } = await supabase.from('tours').select('id').eq('artist_id', artistId).limit(1) as unknown as { data: { id: string }[] | null }
  if (!tours?.[0]) return 0
  const { count } = await supabase
    .from('tour_dates').select('*', { count: 'exact', head: true })
    .eq('tour_id', tours[0].id).gte('date', new Date().toISOString())
  return count ?? 0
}))
export async function buildArtistMetadata(slug: string): Promise<Metadata> {
  const { data: artist } = await criticalRead(`artist meta ${slug}`, db => db
    .from('artists')
    .select('id, name, bio, image_url')
    .eq('slug', slug)
    .single()) as unknown as { data: Pick<Artist, 'id' | 'name' | 'bio' | 'image_url'> | null }

  if (!artist) return { title: 'Artist Not Found' }

  const [upcomingEvents, tourDateCount] = await Promise.all([
    getArtistUpcomingEvents(artist.id),
    getArtistTourDateCount(artist.id),
  ])
  const title       = artistPageTitle(artist.name, upcomingEvents.map(e => e.startDate))
  const description = artistMetaDescription(artist.name, upcomingEvents)
  // Artists with nothing upcoming have an empty page — keep it out of the index
  // until there is something on it.
  const photo       = artistPhotoUrl(artist.name, artist.image_url)
  const indexable = shouldIndexArtistPage({ upcomingEvents: upcomingEvents.length, tourDates: tourDateCount, hasPhoto: Boolean(photo) })
  const ogImage     = photo ? new URL(photo, 'https://www.theshowfinder.com').toString() : 'https://www.theshowfinder.com/og-image.png'
  const canonical   = `https://www.theshowfinder.com/artists/${slug}`

  return {
    title,
    description,
    alternates: { canonical },
    ...(indexable ? {} : { robots: { index: false, follow: true } }),
    openGraph: {
      title:       `${title} | TheShowFinder`,
      description,
      type:        'website',
      url:         canonical,
      images: [{
        url:    ogImage,
        width:  1200,
        height: 630,
        alt:    artist.name,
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

export async function ArtistPageView({ slug, city }: { slug: string; city?: string }) {
  const seoAlias = getArtistSeoAlias(slug)
  if (seoAlias) redirect(`/artists/${seoAlias}`)

  const supabase = createPublicClient()

  // Retried; a database failure throws instead of a 404 (src/lib/dbResult.ts, 21 Dec 2026).
  const { data: artist } = await withDbRetry(() => supabase
    .from('artists')
    .select('*')
    .eq('slug', slug)
    .single(), `artist ${slug}`) as unknown as { data: Artist | null }

  if (!artist) notFound()
  // A duplicate record merged into another (src/lib/artistMerge.ts): its page moves there for good.
  const mergedInto = (artist as Artist & { merged_into?: string | null }).merged_into
  if (mergedInto) {
    const { data: kept } = await criticalRead(`artist merged ${slug}`, db => db.from('artists').select('slug').eq('id', mergedInto).maybeSingle()) as unknown as { data: { slug: string } | null }
    if (kept?.slug) permanentRedirect(`/artists/${kept.slug}${city ? `/in/${encodeURIComponent(city)}` : ''}`)
  }

  const { data: tours } = await criticalRead(`artist tour ${slug}`, db => db
    .from('tours')
    .select('*')
    .eq('artist_id', artist.id)
    .order('created_at', { ascending: false })
    .limit(1)) as unknown as { data: Tour[] | null }

  const tour = tours?.[0] ?? null

  const { data: tourDates } = tour
    ? await criticalRead(`artist tour dates ${slug}`, db => db
        .from('tour_dates')
        .select('*')
        .eq('tour_id', tour.id)
        .order('date', { ascending: true })) as unknown as { data: TourDate[] | null }
    : { data: [] as TourDate[] }

  const dates = tourDates ?? []
  const now = new Date().toISOString()
  const upcoming = dates.filter(d => d.date >= now)
  // Real upcoming shows from the events table (see getArtistUpcomingEvents).
  const artistPhoto = artistPhotoUrl(artist.name, artist.image_url)
  const allRows = await getArtistUpcomingEvents(artist.id)
  // The dates list and the top "Get tickets" button put a city's dates first on the client
  // (components/browse/CityFirstDates.tsx): the page's own city on /in/<city>, else the city the
  // visitor was just browsing. The server order stays soonest first.
  const eventRows = allRows
  const inCity = (e: ArtistEventRow) => !!city && (e.venueCity ?? '').toLowerCase() === city.toLowerCase()
  const nextShow = allRows.find(inCity) ?? allRows[0] ?? null
  const dateCount = dates.length > 0 ? upcoming.length : allRows.length
  // "<Artist> UK Tour Dates 2027" and one line saying how many dates and where: what people search for.
  const yearSpan = tourYearSpan(dates.length > 0 ? upcoming.map(d => d.date) : allRows.map(e => e.startDate))
  const tourSummary = artistTourSummary(allRows)

  const onSaleLabel = artist.onsale_date
    ? new Date(artist.onsale_date).toLocaleDateString('en-GB', { timeZone: 'Europe/London',
        weekday: 'long', day: 'numeric', month: 'long',
        hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
      }).replace(',', '')
    : null

  const canonicalUrl = `https://www.theshowfinder.com/artists/${artist.slug}`

  // One MusicEvent per upcoming date, bundled under a single @graph — this is
  // what lets an artist page surface as a rich "tour dates" result in Google.
  const tourEventsSchema = upcoming.map(d => ({
    '@type':    'MusicEvent',
    name:       `${artist.name} — ${d.venue_name}`,
    url:        canonicalUrl,
    startDate:  d.date,
    eventStatus: d.status === 'cancelled' ? 'https://schema.org/EventCancelled' : 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type':  'Place',
      name:     d.venue_name,
      address:  { '@type': 'PostalAddress', addressLocality: d.city, addressCountry: 'GB' },
    },
    // Same rationale as buildEventSchema in src/lib/jsonld.ts: the venue is
    // the best available proxy for "organizer" (no promoter data in the DB),
    // and offers is always present since every tour date has a ticket link
    // to fall back to (the artist's own ticket URL, or the artist page
    // itself) — only `price` stays omitted, since we don't have per-date
    // pricing and won't fabricate a number.
    organizer: { '@type': 'Organization', name: d.venue_name },
    performer: { '@type': 'MusicGroup', name: artist.name },
    // Google's Event guidance wants a description and image on every Event, so
    // use the artist's own photo and a factual line built from real fields.
    description: fallbackEventDescription({ name: artist.name, startDate: d.date, venueName: d.venue_name, city: d.city }),
    image: [artistPhoto ? new URL(artistPhoto, SITE_IMAGE_URL).toString() : SITE_IMAGE_URL],
    offers: {
      '@type':       'Offer',
      url:            canonicalUrl,
      priceCurrency:  'GBP',
      availability:   'https://schema.org/InStock',
      ...(earliestOnSale(artist.onsale_date) ? { validFrom: earliestOnSale(artist.onsale_date) } : {}),
    },
  }))

  // Same idea for events-table dates: one MusicEvent each, pointing at that
  // event's own page. Only used when there are no curated tour dates, so the
  // two never double-count. No price — we won't invent one.
  const eventsSchema = dates.length > 0 ? [] : allRows.slice(0, 25).map(e => ({
    '@type':    'MusicEvent',
    name:       e.title,
    url:        `https://www.theshowfinder.com/events/${e.slug}`,
    startDate:  e.startDate,
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type':  'Place',
      name:     e.venueName ?? 'United Kingdom',
      address:  { '@type': 'PostalAddress', ...(e.venueCity ? { addressLocality: e.venueCity } : {}), addressCountry: 'GB' },
    },
    performer: { '@type': 'MusicGroup', name: artist.name },
    description: fallbackEventDescription({ name: e.title, startDate: e.startDate, venueName: e.venueName, city: e.venueCity }),
    image: [artistPhoto ? new URL(artistPhoto, SITE_IMAGE_URL).toString() : SITE_IMAGE_URL],
    offers: {
      '@type':       'Offer',
      url:            `https://www.theshowfinder.com/events/${e.slug}`,
      priceCurrency:  'GBP',
      availability:   e.status === 'sold_out' ? 'https://schema.org/SoldOut' : 'https://schema.org/InStock',
      ...(e.onSaleDate ? { validFrom: e.onSaleDate } : {}),
    },
  }))

  const breadcrumbSchema = buildBreadcrumbSchema([
    { name: 'Home',    url: 'https://www.theshowfinder.com' },
    { name: 'Artists', url: 'https://www.theshowfinder.com/artists' },
    { name: artist.name, url: canonicalUrl },
  ])

  // Profile info filled in by the enrich-artists job (see migration 052). All
  // optional: an artist with none of it just shows dates, as before.
  const extras = artist as Artist & { wikipedia_url?: string | null; bio_source?: string | null; social_links?: ArtistSocialLinks | null; musicbrainz_id?: string | null; enriched_at?: string | null }

  // First time anyone opens an artist we haven't enriched: fetch genre, links
  // and bio in the background (after the response is sent), so it shows on the
  // next refresh of this page. The nightly job covers the rest.
  if (!extras.enriched_at && artist.ticketmaster_id) {
    after(async () => {
      try { await enrichArtist(createAdminClient(), { ...artist, enriched_at: null }) } catch { /* best effort */ }
    })
  }

  // Always something to say: the real bio when we have one, otherwise a factual
  // summary built from this artist's own dates. Genre falls back to the kind of
  // show (live music, comedy, theatre...).
  const factSummary = dates.length > 0 ? '' : buildArtistSummary(artist.name, allRows)
  const hasRealAbout = Boolean(artist.description || artist.bio)
  const aboutText = artist.description || artist.bio || factSummary || null
  const genreLabel = artist.genre || fallbackGenreLabel(allRows)
  const social = extras.social_links ?? {}
  const profileLinks: { label: string; href: string }[] = [
    artist.website ? { label: 'Official site', href: artist.website } : null,
    social.spotify ? { label: 'Spotify', href: social.spotify } : null,
    social.youtube ? { label: 'YouTube', href: social.youtube } : null,
    social.instagram ? { label: 'Instagram', href: social.instagram } : null,
    social.twitter ? { label: 'X / Twitter', href: social.twitter } : null,
    social.facebook ? { label: 'Facebook', href: social.facebook } : null,
  ].filter((l): l is { label: string; href: string } => l !== null)
  const artistSchema = {
    '@context': 'https://schema.org',
    '@type': 'MusicGroup',
    name: artist.name,
    url: canonicalUrl,
    ...(artistPhoto ? { image: new URL(artistPhoto, SITE_IMAGE_URL).toString() } : {}),
    ...(genreLabel ? { genre: genreLabel } : {}),
    ...(aboutText ? { description: aboutText } : {}),
    ...(profileLinks.length || extras.wikipedia_url
      ? { sameAs: [...profileLinks.map(l => l.href), ...(extras.wikipedia_url ? [extras.wikipedia_url] : [])] }
      : {}),
  }

  return (
    <div className="min-h-screen bg-[#F5F5F0]">
      {eventsSchema.length > 0 && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdScript({ '@context': 'https://schema.org', '@graph': eventsSchema }) }}
        />
      )}
      {tourEventsSchema.length > 0 && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdScript({ '@context': 'https://schema.org', '@graph': tourEventsSchema }) }}
        />
      )}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(breadcrumbSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(artistSchema) }}
      />
      {/* Hero */}
      <div className="relative h-[50vh] min-h-[380px] overflow-hidden bg-slate-900">
        {artistPhoto ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={artistPhoto}
            alt={artist.name}
            className="w-full h-full object-cover object-top"
            // Club artwork is a crowd scene: keep the faces and scarf in the wide, short hero rather than the top edge.
            style={{ filter: 'brightness(0.55)', ...(teamImageFor(artist.name) ? { objectPosition: '50% 38%' } : {}) }}
          />
        ) : (
          // No artist photo: show the picture for the kind of show (sport, comedy, theatre...) rather than a blank gradient.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={fallbackEventImage(dominantArtistCategory(allRows) ?? 'concert', artist.name)}
            alt=""
            className="w-full h-full object-cover object-center"
            style={{ filter: 'brightness(0.55)' }}
          />
        )}
        <div className="absolute inset-0 flex flex-col justify-end">
          <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 pb-10">
            {artist.tour_name && (
              <p className="text-white/70 text-sm font-semibold uppercase tracking-widest mb-2">
                {artist.tour_name}
              </p>
            )}
            <h1 className="text-5xl sm:text-6xl font-extrabold text-white leading-tight mb-3">
              {artist.name}
            </h1>
            <div className="flex flex-wrap items-start gap-3">
              {onSaleLabel && (
                <span className="inline-flex items-center gap-2 text-sm font-bold px-4 min-h-[44px] rounded-full text-white" style={{ backgroundColor: '#026CDF' }}>
                  🎟️ On sale {onSaleLabel}
                </span>
              )}
              <FollowButton kind="artist" slug={artist.slug} name={artist.name} source="artist" />
              <CalendarSubscribe path={`/calendar/artists/${artist.slug}.ics`} label="Add dates to calendar" />
              <ShareButton
                url={canonicalUrl}
                title={`${artist.name} tickets`}
                text={buildArtistShareText(artist.name, dateCount)}
                itemId={artist.slug}
                contentType="artist"
                variant="dark"
                label="Share"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="lg:grid lg:grid-cols-3 lg:gap-10">

          {/* Tour dates */}
          <div className="lg:col-span-2">
            {(aboutText || genreLabel || profileLinks.length > 0) && (
              <section aria-label={`About ${artist.name}`} className="bg-white rounded-2xl p-6 mb-8 shadow-sm border border-slate-200">
                <h2 className="text-xl font-extrabold text-slate-900 mb-3">About {artist.name}</h2>
                {genreLabel && (
                  <span className="inline-block text-xs font-bold uppercase tracking-wider text-slate-700 bg-slate-100 px-2.5 py-1 rounded-full mb-3">{genreLabel}</span>
                )}
                {aboutText && <p className="text-slate-700 leading-relaxed">{aboutText}</p>}
                {hasRealAbout && extras.bio_source === 'wikipedia' && !artist.description && extras.wikipedia_url && (
                  <p className="mt-2 text-xs text-slate-400">
                    Source: <a href={extras.wikipedia_url} target="_blank" rel="noopener noreferrer" className="underline">Wikipedia</a> (CC BY-SA)
                  </p>
                )}
                {hasRealAbout && extras.bio_source === 'musicbrainz' && !artist.description && extras.musicbrainz_id && (
                  <p className="mt-2 text-xs text-slate-400">
                    Source: <a href={`https://musicbrainz.org/artist/${extras.musicbrainz_id}`} target="_blank" rel="noopener noreferrer" className="underline">MusicBrainz</a>
                  </p>
                )}
                {profileLinks.length > 0 && (
                  <ul className="mt-4 flex flex-wrap gap-2">
                    {profileLinks.map(l => (
                      <li key={l.label}>
                        <a href={l.href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center min-h-[36px] px-3 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 hover:border-slate-400">{l.label} ↗</a>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <h2 className="text-xl font-extrabold text-slate-900 mb-1">
              {dateCount > 0 ? `${artist.name} UK Tour Dates${yearSpan ? ` ${yearSpan}` : ''} (${dateCount})` : `${artist.name} Tour Dates`}
            </h2>
            {tourSummary && <p className="text-sm text-slate-600 mb-5">{tourSummary}</p>}
            {!tourSummary && <div className="mb-4" />}

            {city && <SetBrowseCity city={city} />}
            {dates.length === 0 && eventRows.length > 0 ? (
              <CityFirstDates pageCity={city} items={eventRows.map(e => {
                  const dt = new Date(e.startDate)
                  const pounds = (n: number) => `£${Number(n).toFixed(Number(n) % 1 ? 2 : 0)}`
                  return { key: e.id, city: e.venueCity, node: (
                    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden hover:border-slate-400 transition-colors">
                    <Link
                      href={`/events/${e.slug}`}
                      className="px-4 sm:px-6 py-4 flex items-center gap-4 sm:gap-6"
                    >
                      <div className="text-center w-14 shrink-0">
                        <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                          {dt.toLocaleDateString('en-GB', { month: 'short', timeZone: 'Europe/London' })}
                        </div>
                        <div className="text-3xl font-extrabold text-slate-900 leading-none">
                          {dt.toLocaleDateString('en-GB', { day: 'numeric', timeZone: 'Europe/London' })}
                        </div>
                        <div className="text-xs text-slate-400">
                          {dt.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'Europe/London' })}
                        </div>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-slate-900 truncate">{e.venueName ?? e.title}</p>
                        <p className="text-sm text-slate-500 truncate">
                          {[e.venueCity, dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        {e.status === 'sold_out'
                          ? <span className="text-xs font-semibold text-orange-600">Sold out · resale</span>
                          : <span className="text-sm font-bold" style={{ color: '#E8003D' }}>Tickets →</span>}
                        {e.priceFrom && e.status !== 'sold_out' ? <p className="text-xs text-slate-500 mt-0.5">from {pounds(e.priceFrom)}</p> : null}
                      </div>
                    </Link>
                    {e.gigsbergUrl && (
                      <TrackedTicketLink
                        href={outLink('gb', e.gigsbergUrl)}
                        provider="Gigsberg"
                        section="artist_dates"
                        context={e.slug}
                        className="flex items-center justify-between text-white text-sm font-bold px-4 sm:px-6 py-2.5 hover:opacity-90"
                        style={{ backgroundColor: '#1a1f6e' }}
                      >
                        <span>Resale on Gigsberg{e.resaleFrom ? ` · from ${pounds(e.resaleFrom)}` : ' · tickets listed'}</span>
                        <span aria-hidden>→</span>
                      </TrackedTicketLink>
                    )}
                    </div>
                  ) }
                })} />
            ) : dates.length === 0 ? (
              <div className="bg-white rounded-2xl p-8 text-center border border-slate-200 shadow-sm">
                <p className="text-slate-400 text-4xl mb-3">🗓</p>
                <p className="text-slate-500">No dates announced yet — check back soon.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {dates.map(d => {
                  const dt = new Date(d.date)
                  const isPast = d.date < now
                  return (
                    <div
                      key={d.id}
                      className={`bg-white rounded-2xl border border-slate-200 shadow-sm px-6 py-4 flex items-center gap-6 ${isPast ? 'opacity-50' : ''}`}
                    >
                      {/* Date block */}
                      <div className="text-center w-14 shrink-0">
                        <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                          {dt.toLocaleDateString('en-GB', { timeZone: 'Europe/London', month: 'short' })}
                        </div>
                        <div className="text-3xl font-extrabold text-slate-900 leading-none">
                          {dt.getDate()}
                        </div>
                        <div className="text-xs text-slate-400">
                          {dt.toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short' })}
                        </div>
                      </div>

                      {/* Venue info */}
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-slate-900 truncate">{d.venue_name}</p>
                        <p className="text-sm text-slate-500">{d.city}</p>
                      </div>

                      {/* Status / time */}
                      <div className="text-right shrink-0">
                        <p className="text-sm text-slate-400">
                          {dt.toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })}
                        </p>
                        {d.status !== 'upcoming' && (
                          <span className="text-xs font-semibold text-orange-600 capitalize">{d.status}</span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {/* Mobile: the alert card sits straight after the dates (the sidebar copy is desktop only). */}
            <div className="mt-8 lg:hidden">
              <ArtistAlertCard slug={artist.slug} name={artist.name} source="artist" {...artistAlertCopy(artist.name, { hasDates: dateCount > 0 })} />
            </div>

            <div className="mt-10 space-y-10">
              {nextShow?.venueCity && <ArtistsInCity city={nextShow.venueCity} excludeArtistIds={[artist.id]} />}
              <SimilarArtists genre={artist.genre} excludeArtistIds={[artist.id]} />
            </div>

          </div>

          {/* Sidebar */}
          <div className="mt-10 lg:mt-0">
            <div className="sticky top-6 space-y-4">
              {nextShow && !artist.tickets_url && !artist.see_tickets_url && (
                <CityNextShowButton pageCity={city} shows={allRows.map(e => ({ slug: e.slug, startDate: e.startDate, city: e.venueCity }))} />
              )}
              {artist.tickets_url && (
                <div>
                  <TrackedTicketLink
                    href={ticketmasterOutLink(artist.tickets_url)}
                    provider="Ticketmaster"
                    section="primary"
                    context={artist.slug}
                    className="block w-full text-center font-bold text-white py-4 px-6 rounded-2xl text-lg shadow-lg hover:opacity-90 transition-opacity"
                    style={{ backgroundColor: '#E8003D' }}
                  >
                    Get Tickets
                  </TrackedTicketLink>
                  <div className="mt-2 flex justify-center">
                    <CopyLinkButton link={ticketmasterOutLink(artist.tickets_url, undefined, true)} label="Share with friends" />
                  </div>
                </div>
              )}
              {artist.see_tickets_url && (
                <div>
                  <TrackedTicketLink
                    href={outLink('st', artist.see_tickets_url)}
                    provider="See Tickets"
                    section="primary"
                    context={artist.slug}
                    className="block w-full text-center font-bold text-white py-4 px-6 rounded-2xl text-lg shadow-lg hover:opacity-90 transition-opacity"
                    style={{ backgroundColor: '#e4022d' }}
                  >
                    See Tickets
                  </TrackedTicketLink>
                  <div className="mt-2 flex justify-center">
                    <CopyLinkButton link={outLink('st', artist.see_tickets_url, undefined, true)} label="Share with friends" />
                  </div>
                </div>
              )}
              {artist.eventim_url && (
                <TrackedTicketLink
                  href={outLink('ev', artist.eventim_url)}
                  provider="Eventim"
                  section="primary"
                  context={artist.slug}
                  className="block w-full text-center font-bold text-white py-4 px-6 rounded-2xl text-lg shadow-lg hover:opacity-90 transition-opacity"
                  style={{ backgroundColor: '#00a4e0' }}
                >
                  Eventim
                </TrackedTicketLink>
              )}
              {artist.axs_url && (
                <TrackedTicketLink
                  href={artist.axs_url}
                  provider="AXS"
                  section="primary"
                  context={artist.slug}
                  className="block w-full text-center font-bold text-white py-4 px-6 rounded-2xl text-lg shadow-lg hover:opacity-90 transition-opacity"
                  style={{ backgroundColor: '#000000' }}
                >
                  AXS
                </TrackedTicketLink>
              )}
              {artist.gigantic_url && (
                <TrackedTicketLink
                  href={artist.gigantic_url}
                  provider="Gigantic"
                  section="primary"
                  context={artist.slug}
                  className="block w-full text-center font-bold text-white py-4 px-6 rounded-2xl text-lg shadow-lg hover:opacity-90 transition-opacity"
                  style={{ backgroundColor: '#e4022d' }}
                >
                  Gigantic
                </TrackedTicketLink>
              )}

              <div className="hidden lg:block">
                <ArtistAlertCard slug={artist.slug} name={artist.name} source="artist" {...artistAlertCopy(artist.name, { hasDates: dateCount > 0 })} />
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
                <h3 className="font-bold text-slate-900">Tour Info</h3>
                {artist.tour_name && (
                  <div>
                    <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Tour</p>
                    <p className="text-slate-900 font-medium">{artist.tour_name}</p>
                  </div>
                )}
                {onSaleLabel && (
                  <div>
                    <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">On Sale</p>
                    <p className="text-slate-900 font-medium">{onSaleLabel}</p>
                  </div>
                )}
                {upcoming.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">UK Dates</p>
                    <p className="text-slate-900 font-medium">{upcoming.length} show{upcoming.length !== 1 ? 's' : ''}</p>
                  </div>
                )}
              </div>

              {/* Secondary market */}
              {[
                artist.gigsberg_url && !isBareProviderHomepage(artist.gigsberg_url) ? { name: 'Gigsberg', bg: '#1a1f6e', href: outLink('gb', artist.gigsberg_url) } : null,
                artist.viagogo_url && !isBareProviderHomepage(artist.viagogo_url) ? { name: 'Viagogo', bg: '#00a650', href: outLink('vg', artist.viagogo_url) } : null,
                artist.stubhub_url && !isBareProviderHomepage(artist.stubhub_url) ? { name: 'StubHub', bg: '#400078', href: outLink('sh', artist.stubhub_url) } : null,
                artist.vivid_seats_url && !isBareProviderHomepage(artist.vivid_seats_url) ? { name: 'Vivid Seats', bg: '#02044a', href: outLink('vs', artist.vivid_seats_url) } : null,
              ].filter(Boolean).length > 0 && <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
                <h3 className="font-bold text-slate-900 mb-0.5">Available Now</h3>
                <p className="text-xs text-slate-400 mb-4">Tickets available on secondary market</p>
                <div className="space-y-2">
                  {[
                    ...(artist.gigsberg_url && !isBareProviderHomepage(artist.gigsberg_url) ? [{ name: 'Gigsberg', bg: '#1a1f6e', href: outLink('gb', artist.gigsberg_url) }] : []),
                    ...(artist.viagogo_url && !isBareProviderHomepage(artist.viagogo_url) ? [{ name: 'Viagogo', bg: '#00a650', href: outLink('vg', artist.viagogo_url) }] : []),
                    ...(artist.stubhub_url && !isBareProviderHomepage(artist.stubhub_url) ? [{ name: 'StubHub', bg: '#400078', href: outLink('sh', artist.stubhub_url) }] : []),
                    ...(artist.vivid_seats_url && !isBareProviderHomepage(artist.vivid_seats_url) ? [{ name: 'Vivid Seats', bg: '#02044a', href: outLink('vs', artist.vivid_seats_url) }] : []),
                  ].map(({ name, bg, href }) => (
                    <TrackedTicketLink
                      key={name}
                      href={href}
                      provider={name}
                      section="secondary_market"
                      context={artist.slug}
                      className="block w-full text-center font-bold text-white py-2.5 px-4 rounded-xl text-sm hover:opacity-90 transition-opacity"
                      style={{ backgroundColor: bg }}
                    >
                      {name}
                    </TrackedTicketLink>
                  ))}
                </div>
              </div>}

              <Link
                href="/on-sale-this-week"
                className="block text-center text-sm font-semibold py-3 px-5 rounded-xl border-2 border-slate-200 text-slate-600 hover:border-slate-400 transition-colors"
              >
                ← All on-sale this week
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
