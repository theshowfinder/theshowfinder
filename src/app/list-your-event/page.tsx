import type { Metadata } from 'next'
import Link from 'next/link'
import { CITIES } from '@/lib/cities'
import ListEventForm from './ListEventForm'

export const metadata: Metadata = {
  title: 'List Your Event Free (UK) | Promote Your Gig, Club Night or Local Event',
  description: 'List your gig, club night, comedy show, quiz or local event free, anywhere in the UK. Paste your existing event link and it fills itself in, your first event is featured free, and you can sell tickets and keep 100% of your price.',
  alternates: { canonical: 'https://www.theshowfinder.com/list-your-event' },
}

// Answers people (and AI search) look for when they want somewhere to list or promote an event. Shown on the page
// and as FAQPage data. Keep them true: they describe how List your event works today.
const FAQS: [string, string][] = [
  ['Where can I list my event for free in the UK?', 'Right here. TheShowFinder lists gigs, club nights, comedy, theatre, quizzes, classes and community events anywhere in the UK for free. Your event shows on your town or city page, the venue page and in search on the site, where people look for something to do.'],
  ['How long does it take?', 'About two minutes. Most listings go live straight away; a few are checked by a person first and are usually live within a day.'],
  ['My event is already on Eventbrite, Skiddle or my own website. Do I have to type it all again?', 'No. Paste the link to your event page at the top of the form and we fill in the name, date, time, venue, description, price and picture for you. You just check it and press list.'],
  ['Can I list a weekly or monthly event?', 'Yes. Add the first date, then choose weekly, fortnightly or monthly (up to 12 more dates), or pick the dates one by one. Each date gets its own listing.'],
  ['How do I promote my event to more people?', 'Your first event with us is featured free until the night: top of your city page, "This weekend", our social posts and the weekly email. After that, a Boost is £9.95 per event, or the Promoter plan features every event you list for £19.95 a month.'],
  ['Can I sell tickets too?', 'Yes, if you want. Link to wherever you already sell, or sell through us: you keep 100% of your ticket price, paid to your bank as you sell, and buyers pay a small booking fee. Free events cost nothing.'],
  ['What happens after my event?', 'The next morning we email you how many people looked at your listing and clicked through to your tickets, so you know what worked, with a quick link to list your next one.'],
]

export default async function ListYourEventPage({ searchParams }: { searchParams: Promise<{ city?: string; ticketing?: string }> }) {
  const { city, ticketing } = await searchParams
  const initialTicketing = ticketing === 'paid' || ticketing === 'free' ? ticketing : undefined
  const cities = CITIES.map(c => c.name).sort()
  const initialCity = cities.find(c => c.toLowerCase() === (city ?? '').toLowerCase())
  const faqSchema = {
    '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: FAQS.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  }
  return (
    <main className="min-h-screen bg-[#F5F5F0]">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />
      <section className="bg-[#1A1A2E] text-white">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
          <p className="text-xs font-extrabold uppercase tracking-widest text-[#E8003D]">For promoters, venues and bands</p>
          <h1 className="mt-2 text-3xl sm:text-5xl font-extrabold leading-tight">Get your event in front of people looking for something to do</h1>
          <p className="mt-4 text-lg text-white/80">Add your gig, club night, comedy show or local event in two minutes, anywhere in the UK. Listing is free. Link to your own ticket page, or sell tickets through us and keep 100% of your ticket price, paid to your bank as you sell.</p>
          <p className="mt-3"><Link href="/sell-tickets" className="font-bold underline text-white">Why sell tickets with us? See the benefits →</Link></p>
          <ul className="mt-6 grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <li className="rounded-2xl bg-white/10 p-4"><strong className="block text-base">Free listing</strong>Your town page, venue page and search</li>
            <li className="rounded-2xl bg-white/10 p-4"><strong className="block text-base">Sell tickets</strong>You keep every penny. Buyers pay a small fee</li>
            <li className="rounded-2xl bg-white/10 p-4"><strong className="block text-base">First event featured free</strong>Then Boost £9.95: featured until the night, socials and the weekly email</li>
            <li className="rounded-2xl bg-white/10 p-4"><strong className="block text-base">Promoter £19.95/mo</strong>Every event boosted plus your own page</li>
          </ul>
        </div>
      </section>
      <section className="max-w-2xl mx-auto px-4 sm:px-6 py-10">
        <div className="rounded-3xl bg-white border border-slate-200 shadow-sm p-5 sm:p-8">
          <ListEventForm cities={cities} initialCity={initialCity} initialTicketing={initialTicketing} />
        </div>
        <section className="mt-10">
          <h2 className="text-2xl font-extrabold text-slate-900 mb-4">Questions organisers ask</h2>
          <div className="space-y-3">
            {FAQS.map(([q, a]) => (
              <details key={q} className="rounded-2xl bg-white border border-slate-200 p-4">
                <summary className="font-bold text-slate-900 cursor-pointer">{q}</summary>
                <p className="mt-2 text-sm text-slate-600">{a}</p>
              </details>
            ))}
          </div>
        </section>
        <p className="mt-6 text-sm text-slate-500 text-center">Most listings go live straight away; we check anything unusual first. Questions? <a href="mailto:hello@theshowfinder.com" className="underline">hello@theshowfinder.com</a></p>
      </section>
    </main>
  )
}
