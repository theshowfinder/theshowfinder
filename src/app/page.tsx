export const revalidate = 3600
// A page render that takes longer than this has hit a database problem: stop and keep serving the cached copy
// instead of holding a function open for 5 minutes (29 Oct 2026 outage: 26,000 renders stuck for 300s each).
export const maxDuration = 60

import { fetchAllArtists } from '@/lib/allArtists'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import Link from 'next/link'
import { createPublicClient } from '@/lib/supabase/public'

const HOME_OG_DESCRIPTION = 'Discover concerts, theatre, comedy and live events across the UK and find tickets from official sellers.'
const HOME_OG_IMAGE = 'https://www.theshowfinder.com/og-image.png'

export const metadata: Metadata = {
  title: { absolute: 'TheShowFinder | Find Concerts & Live Events in the UK' },
  description: HOME_OG_DESCRIPTION,
  alternates: { canonical: 'https://www.theshowfinder.com' },
  openGraph: {
    title:       'TheShowFinder | Find Concerts & Live Events in the UK',
    description: HOME_OG_DESCRIPTION,
    url:         'https://www.theshowfinder.com',
    images:      [{ url: HOME_OG_IMAGE, width: 1200, height: 630, alt: 'TheShowFinder — Find Your Next Unforgettable Show' }],
  },
  twitter: {
    card:        'summary_large_image',
    title:       'TheShowFinder | Find Concerts & Live Events in the UK',
    description: HOME_OG_DESCRIPTION,
    images:      [HOME_OG_IMAGE],
  },
}
import SearchBar from '@/components/SearchBar'
import CitiesGrid from '@/components/CitiesGrid'
import NewsletterSignup from '@/components/NewsletterSignup'
import LocationBanner from '@/components/LocationBanner'
import LocalSpotlight from '@/components/LocalSpotlight'
import LocalHeroCopy from '@/components/LocalHeroCopy'
import CategoryStrip from '@/components/CategoryStrip'
import WestEndStrip from '@/components/WestEndStrip'
import HeadlineNews from '@/components/HeadlineNews'
import type { EventWithVenue } from '@/lib/types/database'
import { saleBadgeText, groupDateCount } from '@/lib/on-sale'
import { fetchEventsThisWeek, fetchOnSaleThisWeek, attachTourDateCounts, LIVE_EVENT_STATUSES } from '@/lib/eventPools'
import { listedEventsCount } from '@/lib/listedEvents'
import { CITIES } from '@/lib/cities'
import { fetchHighDemandEvents } from '@/lib/highDemand'
import { demandLabel } from '@/lib/highDemandScore'
import ScrollRail from '@/components/ScrollRail'
import { WeekFeature, ResaleCard } from '@/components/home/HomeCards'
import { isAttraction } from '@/lib/eventMix'
import OnSaleMosaic, { type OnSaleMosaicTile } from '@/components/OnSaleMosaic'
import { pickOnSaleMosaic } from '@/lib/onSaleMosaic'
import { londonDayWithYear } from '@/lib/cityBrief'
import { eventImageUrl, artistPhotoUrl } from '@/lib/eventImages'
import { venueLabel } from '@/lib/displayTitle'
import { isFestiveSeason, onePerShow } from '@/lib/festive'
import { isFestiveShow } from '@/lib/citySeasonSeo'
import { londonDaysAheadWindow } from '@/lib/intelligence'

function HomeSectionSkeleton() {
  return (
    <div className="min-h-[260px] py-10" aria-hidden="true">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="h-4 w-36 rounded bg-slate-200/70 animate-pulse mb-3" />
        <div className="h-8 w-64 rounded bg-slate-200/70 animate-pulse mb-7" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="h-36 rounded-2xl bg-slate-200/60 animate-pulse" />
          ))}
        </div>
      </div>
    </div>
  )
}

async function HotTicketsStrip() {
  const events = await fetchHighDemandEvents(createPublicClient(), { limit: 12 })
  if (!events.length) return null
  return (
    <section className="py-10 sm:py-14" style={{ backgroundColor: '#1a1f6e' }}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-end justify-between gap-4 mb-7">
          <div>
            <p className="font-bold text-xs uppercase tracking-widest mb-1" style={{ color: '#FFD23F' }}>Hot tickets</p>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white">Sold out? Still available.</h2>
            <p className="text-white/70 mt-2 text-sm">Big UK shows that sell fast, with tickets listed by fans right now.</p>
          </div>
          <Link href="/hot-tickets" className="text-sm font-semibold whitespace-nowrap text-white/60 hover:text-white transition-colors">
            See all hot tickets →
          </Link>
        </div>
        <ScrollRail label="Hot tickets" columns={4}>
          {events.map(event => <ResaleCard key={event.id} event={event} label={demandLabel(event)} />)}
        </ScrollRail>
      </div>
    </section>
  )
}

function fmtCount(n: number): string {
  if (n >= 10000) return `${(Math.floor(n / 1000) * 1000).toLocaleString('en-GB')}+`
  if (n >= 1000)  return `${(Math.floor(n / 100)  * 100 ).toLocaleString('en-GB')}+`
  return `${n}+`
}

async function HomepageStats() {
  const supabase = createPublicClient()
  const now = new Date().toISOString()

  const [{ count: eventCount }, { count: venueCount }] = await Promise.all([
    // Canonical count: de-duplicated listings, live statuses, future only.
    listedEventsCount(supabase, { fromISO: now }),
    supabase.from('venues').select('*', { count: 'exact', head: true }),
  ])

  const stats = [
    { value: fmtCount(eventCount ?? 0), label: 'Events listed' },
    { value: fmtCount(venueCount ?? 0), label: 'Venues'        },
    { value: String(CITIES.length),     label: 'UK cities'     },
  ]

  return (
    <dl className="grid grid-cols-3 gap-4 sm:gap-8 text-center">
      {stats.map(({ value, label }) => (
        <div key={label} className="flex flex-col-reverse">
          <dt className="text-white/60 text-sm">{label}</dt>
          <dd className="text-3xl sm:text-4xl font-extrabold mb-1" style={{ color: '#FFD700' }}>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

// The block straight under the hero: only shows whose public on-sale (or presale) falls in the current week, as an
// image mosaic (big tile = the most prominent show). Same pool as /on-sale-this-week, so a tile never 404s on click.
async function OnSaleMosaicSection() {
  const supabase = createPublicClient()
  const artistsData = await fetchAllArtists(supabase)
  const allGroups = await fetchOnSaleThisWeek(supabase, artistsData ?? [], { limit: 500 })
  // Same whole-tour count the click-through page lists, so a tile's "N UK dates" always matches it.
  const picked = await attachTourDateCounts(supabase, pickOnSaleMosaic(allGroups))

  const now = new Date()
  const tiles: OnSaleMosaicTile[] = picked.map(g => {
    const events = [...g.events].sort((a, b) => a.start_date.localeCompare(b.start_date))
    const first = events[0]
    const dates = groupDateCount(g)
    return {
      href: `/on-sale-this-week/${g.slug}`,
      title: g.artistName,
      imageUrl: eventImageUrl(artistPhotoUrl(g.artistName, g.image_url), first.category, first.title),
      chip: saleBadgeText(g.saleType, g.onsale_date),
      presale: g.saleType === 'presale',
      meta: dates > 1
        ? `${dates} UK dates`
        : `${venueLabel(first.venue_name, first.venue_city)} · ${londonDayWithYear(first.start_date, now)}`,
    }
  })
  return <OnSaleMosaic tiles={tiles} total={allGroups.length} />
}

async function EventsThisWeekNational() {
  const supabase = createPublicClient()

  // Biggest venues first, next 7 days, no city filter — the "generalised,
  // biggest events, no small local stuff" version of Events This Week that
  // belongs on the national homepage. Same shared helper city pages use
  // (src/lib/eventPools.ts), just called without a `city`.
  // Headline shows only: no council/tourism listings, and no attraction day-tickets ("Sea Life – Standard Entry").
  const DAY_TICKET = /\b(standard|general|day|family)\s+(entry|admission|ticket)\b|\bentry ticket\b|\badmission\b|\bday pass\b/i
  const headline = (await fetchEventsThisWeek(supabase, { limit: 24 }))
    .filter(e => e.category !== 'local' && !DAY_TICKET.test(e.title) && !/\b(experience|exhibition)\b/i.test(e.title) && !isAttraction(e))
  // The big card is the biggest venue's show this week; the list keeps date order.
  const lead = [...headline].sort((a, b) => (b.venue_capacity ?? 0) - (a.venue_capacity ?? 0))[0]
  const events = lead ? [lead, ...headline.filter(e => e.id !== lead.id).slice(0, 5)] : []

  if (!events.length) return null

  return (
    <section className="bg-white py-10 sm:py-14">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-end justify-between mb-7">
          <div>
            <p className="font-bold text-xs uppercase tracking-widest mb-1" style={{ color: '#E8003D' }}>
              Next 7 days
            </p>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900">Events This Week</h2>
          </div>
          <Link href="/this-week" className="text-sm font-semibold whitespace-nowrap hover:underline" style={{ color: '#E8003D' }}>
            See everything this week →
          </Link>
        </div>
        <WeekFeature events={events} />
      </div>
    </section>
  )
}

// Festive edition (Chris, 16 Dec 2026): during the festive season (src/lib/festive.ts) the week's section moves to the top
// of the homepage as Christmas shows this week: pantos, Nutcrackers, carols, Christmas concerts, New Year's Eve. One card
// per show, biggest venues first. Falls back to the normal Events This Week if there are too few festive shows.
const FESTIVE_SEARCH = ['christmas', 'xmas', 'panto', 'carol', 'nutcracker', 'santa', 'festive', 'cinderella', 'aladdin', 'beanstalk',
  'snow white', 'peter pan', 'sleeping beauty', 'whittington', 'beauty and the beast', 'mother goose', 'goldilocks', 'robin hood',
  'puss in boots', 'babes in the wood', 'rapunzel', 'elf', 'new year', 'hogmanay', 'nye', 'winter wonderland', 'yule', 'reindeer']

async function FestiveEdition() {
  const supabase = createPublicClient()
  const now = new Date()
  const { data } = await supabase
    .from('listed_events_with_venue')
    .select('*')
    .gte('start_date', now.toISOString())
    .lt('start_date', londonDaysAheadWindow(now, 8).endISO)
    .in('status', LIVE_EVENT_STATUSES)
    .or(FESTIVE_SEARCH.map(w => `title.ilike.%${w}%`).join(','))
    .order('venue_capacity', { ascending: false, nullsFirst: false })
    .order('start_date', { ascending: true })
    .limit(600) as unknown as { data: EventWithVenue[] | null }
  // One show per venue as well, so a big venue's several Christmas nights don't fill the list.
  const venues = new Set<string>()
  const shows = onePerShow((data ?? []).filter(e => isFestiveShow({ title: e.title, category: e.category ?? null })))
    .filter(e => { const v = e.venue_id ?? e.venue_name ?? e.id; if (venues.has(v)) return false; venues.add(v); return true })
  if (shows.length < 3) return <EventsThisWeekNational />
  const [lead, ...rest] = shows
  const events = [lead, ...rest.slice(0, 5).sort((a, b) => a.start_date.localeCompare(b.start_date))]

  return (
    <section className="relative overflow-hidden py-10 sm:py-14" style={{ background: 'linear-gradient(160deg, #0b3d2c 0%, #12573f 55%, #7a0f1f 130%)' }}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative">
        <div className="flex items-end justify-between mb-7 gap-4">
          <div>
            <p className="font-bold text-xs uppercase tracking-widest mb-1" style={{ color: '#FFD700' }}>
              🎄 Festive edition · next 7 days
            </p>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white">Christmas Shows This Week</h2>
            <p className="text-sm text-white/70 mt-1">Pantos, Nutcrackers, carols and Christmas concerts across the UK.</p>
          </div>
          <Link href="/this-week" className="text-sm font-semibold whitespace-nowrap text-white/80 hover:text-white hover:underline">
            Everything this week →
          </Link>
        </div>
        <WeekFeature events={events} leadLabel="This week's big Christmas show" />
      </div>
    </section>
  )
}

export default function HomePage() {
  return (
    <>
      {/* ── HEADLINE NEWS: our newest tour announcements, newest first ── */}
      <Suspense fallback={null}>
        <HeadlineNews />
      </Suspense>

      {/* ── HERO ────────────────────────────────────────────────── */}
      <section
        className="relative overflow-hidden flex flex-col items-center justify-center text-white min-h-[44vh] md:min-h-[62vh]"
        style={{ backgroundColor: '#1A1A2E' }}
      >
        {/* Background image */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/heroshowfinder.webp"
          fetchPriority="high"
          alt="Crowd at a live concert with stage lights"
          className="absolute inset-0 w-full h-full object-cover object-center pointer-events-none select-none"
        />
        {/* Dark overlay */}
        <div className="absolute inset-0 pointer-events-none" style={{ backgroundColor: 'rgba(0,0,0,0.55)' }} />

        {/* Decorative blobs */}
        <div
          className="absolute top-0 right-0 w-[500px] h-[500px] rounded-full -translate-y-1/2 translate-x-1/3 blur-3xl pointer-events-none"
          style={{ backgroundColor: 'rgba(232,0,61,0.15)' }}
        />
        <div className="absolute bottom-0 left-0 w-80 h-80 rounded-full bg-white/5 translate-y-1/2 -translate-x-1/4 blur-3xl pointer-events-none" />

        <div className="relative w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10 md:py-12 text-center z-10">
          {/* Location banner — client-only, renders nothing unless Vercel's
              edge geolocation matched one of our 40 cities (see
              middleware.ts + LocationBanner.tsx) */}
          <div>
            <LocationBanner />
          </div>

          {/* Pre-headline */}
          <p className="inline-flex items-center gap-2 font-bold text-xs sm:text-sm uppercase tracking-widest mb-4 sm:mb-6 bg-white/5 px-3 sm:px-4 py-2 rounded-full border border-white/10"
            style={{ color: '#FFD700' }}>
            🎟️ Concerts, theatre, comedy, sports &amp; family shows
          </p>

          {/* Headline + subtext — swaps to a localized version once a city is
              detected (see LocalHeroCopy.tsx); server always renders the
              generic copy below as the safe default/fallback shape */}
          <LocalHeroCopy />

          {/* Search bar */}
          <div className="flex justify-center min-h-[72px]">
            <Suspense fallback={<div className="h-14 w-full max-w-3xl rounded-2xl bg-white/10 animate-pulse" aria-hidden="true" />}>
              <SearchBar />
            </Suspense>
          </div>

          {/* Category quick-filters */}
          <div className="mt-6 max-w-xl mx-auto min-h-[40px]">
            <Suspense fallback={<div className="h-10 rounded-xl bg-white/10 animate-pulse" aria-hidden="true" />}>
              <CategoryStrip />
            </Suspense>
          </div>

          {/* Trust row */}
          <div className="mt-6 sm:mt-8 flex flex-wrap justify-center gap-x-5 gap-y-1 sm:gap-6 text-xs sm:text-sm text-white/50">
            <span>✓ Free to use</span>
            <span>✓ Updated daily</span>
            <span>✓ {CITIES.length} UK cities</span>
            <Link href="/sell-tickets" className="text-white/80 underline underline-offset-2 hover:text-white">✓ Organisers: sell your tickets with us →</Link>
          </div>
        </div>
      </section>

      {/* ── WHAT'S ON NEAR YOU: the visitor's city (tonight / this weekend / this month) once it is known; then the
           seasonal spotlight in the festive season, otherwise this week's big shows. (24 Dec 2026: the homepage had
           Featured Shows, Events This Week and Just Announced doing much the same job, and someone in Derby looking
           for something to do this weekend had to scroll past all of it first.) ── */}
      <LocalSpotlight />
      {isFestiveSeason() ? (
        <Suspense fallback={<HomeSectionSkeleton />}>
          <FestiveEdition />
        </Suspense>
      ) : (
        <Suspense fallback={<HomeSectionSkeleton />}>
          <EventsThisWeekNational />
        </Suspense>
      )}

      {/* ── ON SALE THIS WEEK ── */}
      <Suspense fallback={<HomeSectionSkeleton />}>
        <OnSaleMosaicSection />
      </Suspense>

      {/* ── UK CITIES ───────────────────────────────────────────── */}
      <section className="bg-slate-900 py-10 sm:py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-end justify-between mb-7">
            <div>
              <p className="font-bold text-xs uppercase tracking-widest mb-1" style={{ color: '#FFD700' }}>
                Browse by location
              </p>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white">Events near you</h2>
            </div>
            <Link href="/events" className="text-sm font-semibold text-white/60 hover:text-white transition-colors hidden sm:block">
              All cities →
            </Link>
          </div>
          <Suspense fallback={
            <div className="flex gap-4 overflow-x-auto pb-2 md:grid md:grid-cols-4 md:gap-5">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="flex-none w-44 md:w-auto h-36 md:h-48 rounded-2xl bg-white/10 animate-pulse" />
              ))}
            </div>
          }>
            <CitiesGrid />
          </Suspense>
        </div>
      </section>

      {/* ── WEST END (theatre is the best-paying ticket category) ── */}
      <Suspense fallback={<HomeSectionSkeleton />}>
        <WestEndStrip />
      </Suspense>

      {/* ── RESALE ON GIGSBERG (best-paying seller; navy band) ─── */}
      <Suspense fallback={<HomeSectionSkeleton />}>
        <HotTicketsStrip />
      </Suspense>

      {/* ── LOCAL EVENT ALERTS ── */}
      <NewsletterSignup />

      {/* ── FOR ORGANISERS & BUSINESSES: one section (selling tickets / listing an event, and advertising) ── */}
      <section className="bg-white py-10 sm:py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border-2 p-6 sm:p-8" style={{ borderColor: '#E8003D' }}>
            <p className="font-bold text-xs uppercase tracking-widest mb-1" style={{ color: '#E8003D' }}>Running an event?</p>
            <h2 className="text-2xl font-extrabold text-slate-900">Sell tickets or list it free</h2>
            <p className="mt-2 text-slate-600">Gigs, club nights, comedy, quizzes, family days: list it in two minutes, anywhere in the UK, and your first event is featured free. Sell tickets through us and keep 100% of your ticket price, paid as you sell, with QR tickets and a door scanner on any phone. Free events cost nothing.</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link href="/list-your-event?ticketing=paid" className="inline-flex rounded-xl px-5 py-3 text-sm font-extrabold text-white" style={{ backgroundColor: '#E8003D' }}>Start selling tickets →</Link>
              <Link href="/list-your-event" className="inline-flex rounded-xl border-2 px-5 py-3 text-sm font-extrabold" style={{ color: '#E8003D', borderColor: '#E8003D' }}>List your event free</Link>
              <Link href="/sell-tickets" className="inline-flex items-center px-2 py-3 text-sm font-bold text-slate-600 underline underline-offset-2">How it works</Link>
            </div>
          </div>
          <Link href="/advertise" className="block rounded-2xl border-2 border-slate-900 p-6 sm:p-8 hover:shadow-lg transition-shadow">
            <p className="font-bold text-xs uppercase tracking-widest mb-1 text-slate-500">Local business?</p>
            <h2 className="text-2xl font-extrabold text-slate-900">Advertise to people going out</h2>
            <p className="mt-2 text-slate-600">Restaurants, bars, hotels and taxis: be seen on the city and event pages of people planning a night out near you.</p>
            <span className="mt-4 inline-flex rounded-xl bg-slate-950 px-5 py-3 text-sm font-extrabold text-white">Advertise with us →</span>
          </Link>
        </div>
      </section>

      {/* ── STATS BAND ──────────────────────────────────────────── */}
      <section className="py-10 sm:py-14" style={{ backgroundColor: '#1A1A2E' }}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Suspense fallback={
            <div className="grid grid-cols-3 gap-4 sm:gap-8 text-center">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i}>
                  <div className="h-10 w-24 mx-auto bg-white/10 rounded animate-pulse mb-1" />
                  <div className="h-4 w-20 mx-auto bg-white/10 rounded animate-pulse" />
                </div>
              ))}
            </div>
          }>
            <HomepageStats />
          </Suspense>
        </div>
      </section>
    </>
  )
}
