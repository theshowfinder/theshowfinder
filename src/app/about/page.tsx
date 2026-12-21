import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title:       'About TheShowFinder',
  description: 'TheShowFinder helps you find concerts, theatre, comedy and live events across the UK, with tickets from official sellers.',
  alternates:  { canonical: 'https://www.theshowfinder.com/about' },
}

export default function AboutPage() {
  return (
    <div className="min-h-screen" style={{ backgroundColor: '#F5F5F0' }}>
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-16">

        <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 mb-10">
          About TheShowFinder
        </h1>

        <div className="space-y-8 text-slate-600 leading-relaxed">

          <p className="text-lg">
            We are a UK events discovery site. We help fans find concerts, theatre, comedy, sports and
            live events across the UK, and link them to tickets from official sellers such as
            Ticketmaster and See Tickets.
          </p>

          <p>
            Our mission is to make finding and buying live event tickets simpler, faster and fairer.
            We show you every option in one place so you can choose where to buy.
          </p>

          <p>
            We cover <strong className="text-slate-900">40 cities</strong> across the UK with thousands
            of upcoming events updated daily.
          </p>
          <h2 id="where-our-information-comes-from" className="text-2xl font-extrabold text-slate-900 pt-4">Where our information comes from</h2>
          <p>
            Show details come from the official listings: Ticketmaster, See Tickets and other ticket sellers, resale
            sites such as StubHub and Gigsberg, and organisers who list their own events with us. Listings are
            checked and updated every day, and cancelled or rescheduled shows are marked as soon as the seller changes them.
          </p>
          <p>
            We only show times the listing gives us: the start time, and doors, finish or set times where the
            organiser has published them. If a time hasn&apos;t been announced, we say so rather than guess. Prices
            are the lowest we found when we last checked, and the seller&apos;s own page always has the final price.
          </p>
          <p>
            Nearest stations come from NaPTAN, the Department for Transport&apos;s list of Great Britain&apos;s stations
            and stops (Open Government Licence v3.0). Distances are straight-line, from the venue to the station.
          </p>
          <p>
            Our tour news is written from the dates and on-sale details in those listings. If you spot something
            wrong, email{' '}
            <a href="mailto:hello@theshowfinder.com" className="font-semibold underline">hello@theshowfinder.com</a>{' '}
            and we&apos;ll put it right.
          </p>
          <h2 id="how-we-make-money" className="text-2xl font-extrabold text-slate-900 pt-4">How we make money</h2>
          <p>
            TheShowFinder is free to use. Some of the links on the site are affiliate links: when you buy tickets,
            book a hotel or reserve parking through them, the seller may pay us a small commission. It never
            changes the price you pay, and it never decides which sellers we show. Every show lists the sellers we
            know about, with official sellers first and resale clearly labelled.
          </p>
          <p>
            Local businesses can also pay to appear on our city and event pages. Those listings are always marked
            as sponsored.
          </p>
          <h2 className="text-2xl font-extrabold text-slate-900 pt-4">Who runs TheShowFinder</h2>
          <p>
            TheShowFinder is run by Chamieville LLC.
          </p>
          <h2 className="text-2xl font-extrabold text-slate-900 pt-4">Get in touch</h2>
          <p>
            Questions, corrections or partnership ideas: email{' '}
            <a href="mailto:hello@theshowfinder.com" className="font-semibold underline">hello@theshowfinder.com</a>.
          </p>

          <div className="flex flex-wrap gap-4 pt-2">
            <Link
              href="/contact"
              className="inline-block font-bold text-white px-6 py-3 rounded-xl text-sm hover:opacity-90 transition-opacity"
              style={{ backgroundColor: '#E8003D' }}
            >
              Contact us
            </Link>
            <Link
              href="/advertise"
              className="inline-block font-bold text-slate-700 bg-white border border-slate-200 px-6 py-3 rounded-xl text-sm hover:shadow-md transition-shadow"
            >
              Advertise with us
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}
