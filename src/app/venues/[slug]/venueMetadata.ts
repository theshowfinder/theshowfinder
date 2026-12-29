import type { Metadata } from 'next'
import { venueWorthIndexing } from '@/lib/pageValue'
import { withDbRetry } from '@/lib/dbResult'
import { criticalRead } from '@/lib/criticalRead'
import { stationsNearVenue } from '@/lib/venueStations'
import { createPublicClient } from '@/lib/supabase/public'
import { LIVE_EVENT_STATUSES } from '@/lib/eventPools'
import { venueSeoTitle, venueSeoDescription } from '@/lib/venueSeo'

interface VenueRow {
  id: string
  name: string
  slug: string
  address: string
  city: string
  postcode: string
  capacity: number | null
  website: string | null
}

export async function buildVenueMetadata(slug: string): Promise<Metadata> {
  const supabase  = createPublicClient()
  const { data: venue } = await withDbRetry(() => supabase
    .from('venues')
    .select('id, name, city, capacity, address, postcode, website, lat, lng')
    .eq('slug', slug)
    .single(), `venue meta ${slug}`) as unknown as { data: (Pick<VenueRow, 'id' | 'name' | 'city' | 'capacity' | 'address' | 'postcode' | 'website'> & { lat: number | null; lng: number | null }) | null }

  if (!venue) return { title: 'Venue Not Found' }

  // What is on here, for a description that tells a searcher something real.
  // The count decides whether the page is indexed, so a failed lookup throws rather than counting as "nothing on".
  const { data: next, count } = await criticalRead(`venue meta events ${slug}`, db => db
    .from('listed_events_with_venue')
    .select('title', { count: 'exact' })
    .eq('venue_id', venue.id)
    .gte('start_date', new Date().toISOString())
    .in('status', LIVE_EVENT_STATUSES)
    .order('start_date', { ascending: true })
    .limit(6)) as unknown as { data: { title: string }[] | null; count: number | null }
  const upcomingCount = count ?? (next?.length ?? 0)

  const capStr      = venue.capacity ? ` — Capacity ${venue.capacity.toLocaleString('en-GB')}` : ''
  // The root layout appends " | TheShowFinder" through its metadata template.
  // Keep this page title bare so venue titles do not repeat the brand suffix.
  const title        = venueSeoTitle(venue.name, venue.city)
  const description  = venueSeoDescription({
    name: venue.name, city: venue.city, capacity: venue.capacity,
    upcomingCount, nextTitles: (next ?? []).map(e => e.title),
  })
  const ogDescription = `Upcoming events at ${venue.name} in ${venue.city}${capStr}.`
  const canonical     = `https://www.theshowfinder.com/venues/${slug}`
  const ogImage       = 'https://www.theshowfinder.com/og-image.png'

  return {
    title,
    description,
    alternates:  { canonical },
    // Indexed with three or more shows on, or with something on plus real facts about the place (address, postcode,
    // website or capacity): pageValue.ts, relaxed 21 Dec 2026. Otherwise kept for visitors, out of the index.
    ...(!venueWorthIndexing({ upcoming: upcomingCount, address: venue.address, postcode: venue.postcode, website: venue.website, capacity: venue.capacity, station: stationsNearVenue(venue).length > 0 }) ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      title,
      description: ogDescription,
      type:        'website',
      url:         canonical,
      images:      [{ url: ogImage, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card:        'summary_large_image',
      title,
      description: ogDescription,
      images:      [ogImage],
    },
  }
}

