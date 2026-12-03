import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { loadOrganiserGroup, loadOrganiserEvents } from '@/lib/organiserGroup'
import { jsonLdScript } from '@/lib/jsonld'

export const revalidate = 3600

// Every organiser who lists events with us gets this page (Chris, 3 Dec 2026), not only Promoter plan accounts.
// Accounts sharing a website (one organiser listing from two inboxes) show as one page; canonical is the main one.
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const g = await loadOrganiserGroup({ slug: (await params).slug })
  if (!g) return { title: 'Organiser not found' }
  const next = g.upcoming ? await loadOrganiserEvents(g, { limit: 3 }) : []
  const where = [...new Set(next.map(e => e.venue?.city).filter(Boolean))].join(', ')
  return {
    // A page with nothing coming up is thin: still reachable, kept out of search until they list again.
    ...(g.upcoming ? {} : { robots: { index: false, follow: true } }),
    title: `${g.name} events and tickets`,
    description: next.length
      ? `${g.upcoming} upcoming ${g.name} event${g.upcoming === 1 ? '' : 's'}${where ? ` in ${where}` : ''}: ${next.map(e => e.title).join(', ')}. Dates, venues and tickets.`
      : `Every upcoming ${g.name} event, with dates, venues and tickets.`,
    alternates: { canonical: `https://www.theshowfinder.com/promoters/${g.primary.slug}` },
  }
}

export default async function PromoterPage({ params }: { params: Promise<{ slug: string }> }) {
  const g = await loadOrganiserGroup({ slug: (await params).slug })
  if (!g) notFound()
  const p = { ...g.primary, name: g.name }
  const events = await loadOrganiserEvents(g)
  const cities = [...new Set(events.map(e => e.venue?.city).filter((c): c is string => !!c))]
  // Organization + a plain ItemList of event URLs: each event page carries its own full Event markup, so nothing
  // here can trip Search Console's Event checks (missing offers / location).
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: p.name,
    url: `https://www.theshowfinder.com/promoters/${p.slug}`,
    ...(p.website ? { sameAs: [p.website] } : {}),
  }
  const list = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: `${p.name} upcoming events`,
    itemListElement: events.slice(0, 30).map((e, i) => ({ '@type': 'ListItem', position: i + 1, url: `https://www.theshowfinder.com/events/${e.slug}`, name: e.title })),
  }
  const links = [p.website && { href: p.website, label: 'Website' }, p.instagram && { href: p.instagram, label: 'Instagram' }, p.facebook && { href: p.facebook, label: 'Facebook' }].filter(Boolean) as { href: string; label: string }[]
  return (
    <main className="min-h-screen bg-[#F5F5F0]">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(schema) }} />
      {events.length > 0 && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(list) }} />}
      <section className="bg-[#1A1A2E] text-white">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 flex items-center gap-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {p.logo_url && <img src={p.logo_url} alt="" className="h-20 w-20 rounded-2xl object-cover bg-white" />}
          <div>
            <p className="text-xs font-extrabold uppercase tracking-widest text-[#E8003D]">Organiser</p>
            <h1 className="text-3xl sm:text-4xl font-extrabold">{p.name}</h1>
            {cities.length > 0 && <p className="mt-1 text-sm text-white/70">Events in {cities.join(', ')}</p>}
            {links.length > 0 && <p className="mt-2 flex flex-wrap gap-3 text-sm">{links.map(l => <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer nofollow" className="underline">{l.label} ↗</a>)}</p>}
          </div>
        </div>
      </section>
      <section className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        {p.bio && <p className="text-slate-700 leading-relaxed whitespace-pre-line">{p.bio}</p>}
        <h2 className="text-xl font-extrabold text-slate-900">Upcoming events ({events.length})</h2>
        {events.length === 0 ? <p className="text-slate-600">No upcoming events right now. Check back soon.</p> : (
          <ul className="space-y-3">
            {events.map(e => (
              <li key={e.id}>
                <Link href={`/events/${e.slug}`} className="flex items-center gap-4 rounded-2xl bg-white border border-slate-200 p-4 hover:border-slate-400">
                  <div className="text-center w-14 shrink-0">
                    <div className="text-xs font-bold uppercase text-slate-400">{new Date(e.start_date).toLocaleDateString('en-GB', { month: 'short', timeZone: 'Europe/London' })}</div>
                    <div className="text-3xl font-extrabold text-slate-900 leading-none">{new Date(e.start_date).toLocaleDateString('en-GB', { day: 'numeric', timeZone: 'Europe/London' })}</div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-slate-900 truncate">{e.title}</p>
                    <p className="text-sm text-slate-500 truncate">{[e.venue?.name, e.venue?.city].filter(Boolean).join(', ')}</p>
                  </div>
                  <span className="text-sm font-bold" style={{ color: '#E8003D' }}>Tickets →</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}
