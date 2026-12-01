import Link from 'next/link'
import { bookingFeePence, gbpFromPence } from '@/lib/tickets'

// Homepage, straight under the hero: we sell tickets and do the ticketing for organisers (Chris, 1 Dec 2026: "We need
// it obvious that we can sell tickets and do the ticketing for people too"). Fee figures come from bookingFeePence,
// so they stay right if the fee changes. Styling follows the site's navy/red; public styling is normally ChatGPT's area.
export default function SellTicketsBanner() {
  const fee5 = gbpFromPence(bookingFeePence(500))
  const fee10 = gbpFromPence(bookingFeePence(1000))
  return (
    <section className="bg-[#E8003D] text-white">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 grid gap-6 lg:grid-cols-[1.4fr_1fr] lg:items-center">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-widest text-white/80">Running an event? We do your ticketing</p>
          <h2 className="mt-1 text-2xl sm:text-4xl font-extrabold leading-tight">Sell your tickets with TheShowFinder. Keep 100% of your ticket price.</h2>
          <ul className="mt-4 grid sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm sm:text-base text-white/95">
            <li>✓ Paid as you sell, straight to your bank</li>
            <li>✓ QR tickets emailed to buyers instantly</li>
            <li>✓ Scan tickets at the door on any phone</li>
            <li>✓ Your event listed free on your city page</li>
            <li>✓ Buyers pay a small fee: {fee5} on a £5 ticket, {fee10} on £10</li>
            <li>✓ Free events cost nothing. No contract</li>
          </ul>
        </div>
        <div className="flex flex-col sm:flex-row lg:flex-col gap-3">
          <Link href="/list-your-event?ticketing=paid" className="inline-flex justify-center items-center min-h-[52px] rounded-xl bg-white px-6 text-base font-extrabold text-[#E8003D] hover:bg-white/90">Start selling tickets →</Link>
          <Link href="/sell-tickets" className="inline-flex justify-center items-center min-h-[52px] rounded-xl ring-2 ring-white/70 px-6 text-base font-extrabold text-white hover:bg-white/10">How it works</Link>
          <p className="text-xs text-white/80 text-center lg:text-left">Set up in about 2 minutes · your first event featured free</p>
        </div>
      </div>
    </section>
  )
}
