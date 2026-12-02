export const revalidate = 10800
// A page render that takes longer than this has hit a database problem: stop and keep serving the cached copy
// instead of holding a function open for 5 minutes (29 Oct 2026 outage: 26,000 renders stuck for 300s each).
export const maxDuration = 60

import { fetchAllArtists } from '@/lib/allArtists'
import type { Metadata } from 'next'
import Link from 'next/link'
import { createPublicClient } from '@/lib/supabase/public'
import NewsletterInline from '@/components/NewsletterInline'
import CalendarSubscribe from '@/components/CalendarSubscribe'
import { ONSALE_FEED_PATH } from '@/lib/calendarFeeds'
import SocialLandingBanner from '@/components/SocialLandingBanner'
import { saleBadgeText, onSaleThisWeekWindow, groupDateCount, type OnSaleGroup } from '@/lib/on-sale'
import { fetchOnSaleThisWeek, attachTourDateCounts } from '@/lib/eventPools'
import FollowButton from '@/components/FollowButton'

const OSW_OG_IMAGE = 'https://www.theshowfinder.com/og-image.png'

export const metadata: Metadata = {
  title:       'Tickets On Sale This Week',
  description: 'See which concerts and live events just went on sale this week in the UK. Be first to grab tickets before they sell out.',
  alternates:  { canonical: 'https://www.theshowfinder.com/on-sale-this-week' },
  openGraph: {
    title:       'Tickets On Sale This Week | TheShowFinder',
    description: 'See which concerts and live events just went on sale this week in the UK. Be first to grab tickets before they sell out.',
    url:         'https://www.theshowfinder.com/on-sale-this-week',
    images:      [{ url: OSW_OG_IMAGE, width: 1200, height: 630, alt: 'Tickets On Sale This Week | TheShowFinder' }],
  },
  twitter: {
    card:        'summary_large_image',
    title:       'Tickets On Sale This Week | TheShowFinder',
    description: 'See which concerts and live events just went on sale this week in the UK. Be first to grab tickets before they sell out.',
    images:      [OSW_OG_IMAGE],
  },
}

export default async function OnSaleThisWeekPage() {
  const supabase = createPublicClient()
  // "This week" means the literal Monday-Sunday UK week, not a rolling
  // 7-day lookahead from today — see on-sale.ts's onSaleThisWeekWindow.
  // ceilISO is the exclusive start of next Monday, so the week's own
  // last day (Sunday) is one millisecond before it.
  const { floorISO, ceilISO } = onSaleThisWeekWindow()
  const weekStart = new Date(floorISO)
  const weekEnd    = new Date(new Date(ceilISO).getTime() - 1)

  // fetchOnSaleThisWeek (src/lib/eventPools.ts) is the single source of
  // truth for this window/sort/dedupe — the /on-sale-this-week/[slug]
  // detail page resolves every card against the same merged pool this
  // produces, so a card rendered here can never 404 on click from a window
  // mismatch (see on-sale.ts's onSaleThisWeekWindow for the full history).
  const artistsData = await fetchAllArtists(supabase)

  const groups = await attachTourDateCounts(supabase, await fetchOnSaleThisWeek(supabase, artistsData ?? [], { limit: 500 }))

  return (
    <div className="min-h-screen" style={{ backgroundColor: '#F5F5F0' }}>

      {/* Header */}
      <div style={{ backgroundColor: '#1A1A2E' }} className="py-12 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <p className="font-bold text-xs uppercase tracking-widest mb-2" style={{ color: '#026CDF' }}>
            Tickets just released
          </p>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-white mb-3">
            On Sale This Week
          </h1>
          <p className="text-white/60 text-base">
            Tickets that went on general sale this week ({weekStart.toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long' })}
            {' '}–{' '}
            {weekEnd.toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long' })}).
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <CalendarSubscribe path={ONSALE_FEED_PATH} label="Get on-sale reminders in your calendar" />
            <Link href="/calendars" className="text-sm text-white/60 hover:text-white underline">How it works</Link>
          </div>
        </div>
      </div>

      {/* Social visitors only (utm_source=tiktok/instagram/youtube): sign-up first */}
      <SocialLandingBanner />

      {/* Results */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        {groups.length === 0 ? (
          <div className="text-center py-24">
            <p className="text-6xl mb-4">🎟️</p>
            <h2 className="text-xl font-semibold text-slate-700 mb-2">Nothing on sale right now</h2>
            <p className="text-slate-500 mb-8">Check back soon — new on-sale dates are added daily.</p>
            <Link
              href="/events"
              className="inline-block px-6 py-3 rounded-xl font-bold text-white text-sm"
              style={{ backgroundColor: '#E8003D' }}
            >
              Browse all events →
            </Link>
          </div>
        ) : (
          <>
            <p className="text-sm text-slate-500 mb-6">
              {groups.length} act{groups.length !== 1 ? 's' : ''} going on sale this week
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
              {groups.map(group => (
                <OnSaleCard key={group.slug} group={group} />
              ))}
            </div>
          </>
        )}

        <div className="mt-12 max-w-2xl">
          <NewsletterInline
            source="on-sale"
            heading="Never miss an on-sale"
            blurb="We email the week's biggest on-sales and presales so you're ready when tickets drop."
          />
        </div>
      </div>
    </div>
  )
}

function OnSaleCard({ group }: { group: OnSaleGroup }) {
  const onSaleLabel = saleBadgeText(group.saleType, group.onsale_date)
  const datesCount  = groupDateCount(group)
  const isPresale   = group.saleType === 'presale'

  return (
    <div className="rounded-2xl overflow-hidden bg-white border border-slate-200 shadow-sm hover:shadow-lg transition-all duration-200 hover:-translate-y-0.5">
    <Link
      href={`/on-sale-this-week/${group.slug}`}
      className="group block"
    >
      {/* Image */}
      <div className="relative h-48 overflow-hidden bg-slate-900">
        {group.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={group.image_url}
            alt={group.artistName}
            className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #1A1A2E, #E8003D)' }}>
            <span className="text-5xl">🎤</span>
          </div>
        )}
        <div className="absolute top-3 left-3">
          <span className="text-xs font-bold uppercase tracking-wider text-white px-2.5 py-1 rounded-full" style={{ backgroundColor: isPresale ? '#E8003D' : '#026CDF' }}>
            {isPresale ? 'Presale' : 'On Sale This Week'}
          </span>
        </div>
      </div>

      {/* Body */}
      <div className="p-4">
        <p className="text-xs font-semibold text-slate-500 mb-1 uppercase tracking-wide">
          {group.dbArtist?.tour_name ?? 'Live Tour'}
        </p>
        <h3 className="font-extrabold text-slate-900 text-lg leading-tight mb-2 group-hover:text-red-600 transition-colors">
          {group.artistName}
        </h3>
        {datesCount > 0 && (
          <p className="text-sm text-slate-500 mb-3">
            🗓 {datesCount} UK date{datesCount !== 1 ? 's' : ''}
          </p>
        )}
        <div className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700">
          🎟️ {onSaleLabel}
        </div>
      </div>
    </Link>
    {/* One-tap alerts for this act: the on-sale email at release, plus new dates (Chris, 2 Dec 2026: most sign-ups
        come from following an act). */}
    {group.dbArtist?.slug && (
      <div className="px-4 pb-4 -mt-1">
        <FollowButton kind="artist" slug={group.dbArtist.slug} name={group.artistName} source="onsale-list" variant="light" label="Email me when it's on sale" />
      </div>
    )}
    </div>
  )
}
