// High demand: big or new UK shows with resale tickets on Gigsberg or StubHub, confirmed sold-out shows first
// (Chris, 13 Dec 2026: "for the high profile events that sell out quickly we want links to the secondary market,
// primarily Gigsberg and StubHub"). Scoring: src/lib/highDemandScore.ts.
export const revalidate = 3600

import Link from 'next/link'
import type { Metadata } from 'next'
import { cache } from 'react'
import { criticalRead } from '@/lib/criticalRead'
import { ResaleCard } from '@/components/home/HomeCards'
import { fetchHighDemandEvents, HOT_TICKETS_MIN_INDEXABLE } from '@/lib/highDemand'
import { demandLabel } from '@/lib/highDemandScore'
import { jsonLdScript, buildBreadcrumbSchema, buildItemListSchema } from '@/lib/jsonld'

const CANONICAL = 'https://www.theshowfinder.com/hot-tickets'
const TITLE = 'Hot Tickets: Sold Out and In-Demand UK Shows With Tickets Still Available'
const DESCRIPTION = 'Sold out and high-demand UK concerts, comedy and sport where fans are still selling tickets. Dates, venues and where tickets are listed right now.'

// The number of shows decides whether the page is indexed: a failed lookup throws, it is never "no hot tickets".
const hotTickets = cache(() => criticalRead('hot tickets', db => fetchHighDemandEvents(db)))

export async function generateMetadata(): Promise<Metadata> {
  const events = await hotTickets()
  return {
    title: TITLE,
    description: DESCRIPTION,
    alternates: { canonical: CANONICAL },
    ...(events.length >= HOT_TICKETS_MIN_INDEXABLE ? {} : { robots: { index: false, follow: true } }),
    openGraph: { title: `${TITLE} | TheShowFinder`, description: DESCRIPTION, url: CANONICAL },
  }
}

export default async function HotTicketsPage() {
  const events = await hotTickets()
  const soldOut = events.filter(e => e.status === 'sold_out')
  const inDemand = events.filter(e => e.status !== 'sold_out')
  const breadcrumb = buildBreadcrumbSchema([
    { name: 'Home', url: 'https://www.theshowfinder.com' },
    { name: 'Hot tickets', url: CANONICAL },
  ])
  const itemList = buildItemListSchema(events.slice(0, 20).map(e => ({ name: e.title, url: `https://www.theshowfinder.com/events/${e.slug}` })))

  const grid = (list: typeof events) => (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
      {list.map(e => <ResaleCard key={e.id} event={e} label={demandLabel(e)} />)}
    </div>
  )

  return (
    <div className="min-h-screen" style={{ backgroundColor: '#F5F5F0' }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(breadcrumb) }} />
      {itemList.itemListElement.length > 0 && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(itemList) }} />}

      <div className="py-14 px-4 sm:px-6 lg:px-8" style={{ backgroundColor: '#1a1f6e' }}>
        <div className="max-w-7xl mx-auto">
          <nav className="text-white/40 text-xs mb-3"><Link href="/" className="hover:text-white/70">Home</Link>{' / Hot tickets'}</nav>
          <p className="font-bold text-xs uppercase tracking-widest mb-2" style={{ color: '#FFD23F' }}>Sold out? Still available</p>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-white mb-2">Hot Tickets</h1>
          <p className="text-white/70 text-sm max-w-2xl">
            Big UK shows that sell fast, and shows that have sold out at the box office, where fans are still selling tickets.
            Open a show to see every place tickets are listed.
          </p>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-12">
        {soldOut.length > 0 && (
          <section>
            <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 mb-1">Sold out at the box office</h2>
            <p className="text-sm text-slate-500 mb-5">The official seller has none left. These are tickets fans are reselling.</p>
            {grid(soldOut)}
          </section>
        )}
        {inDemand.length > 0 && (
          <section>
            <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 mb-1">High demand</h2>
            <p className="text-sm text-slate-500 mb-5">Arena shows and fresh on-sales with tickets listed on resale right now.</p>
            {grid(inDemand)}
          </section>
        )}
        {events.length === 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
            <Link href="/events" className="inline-block font-bold text-white px-6 py-3 rounded-xl" style={{ backgroundColor: '#E8003D' }}>Browse all upcoming events</Link>
          </div>
        )}
        <p className="text-xs text-slate-400 max-w-3xl">
          Resale tickets are sold by fans and traders on marketplaces such as Gigsberg and StubHub. Prices are set by the seller
          and can be above or below face value; check the ticket details before you buy. Availability changes quickly. We may
          earn a commission if you buy through our links; it never changes the price you pay.
        </p>
      </div>
    </div>
  )
}
