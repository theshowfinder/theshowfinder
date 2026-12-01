import type { Metadata } from 'next'
import Link from 'next/link'
import { CITIES } from '@/lib/cities'
import { createAdminClient } from '@/lib/supabase/admin'
import { ticketsStripeReady, ticketsTestMode } from '@/lib/ticketPayments'
import { alertAdmin } from '@/lib/adminAlert'
import ListEventForm from '@/app/list-your-event/ListEventForm'

// A promoter's own sign-up link from our ticket-selling email (Chris, 1 Dec 2026: "a page similar to our sign up page
// for advertising"): theshowfinder.com/sell/<ref> opens the listing form with their name, email and city filled in,
// straight to the form on a phone. The first visit is recorded and Chris gets an email. Unknown refs get the normal
// form. Styling follows /list-your-event and /join (ChatGPT owns public page styling).
export const metadata: Metadata = {
  title: 'List your event and sell tickets | TheShowFinder',
  robots: { index: false, follow: false },
}
export const dynamic = 'force-dynamic'

type Prospect = { id: string; name: string | null; email: string | null; city: string | null; status: string; clicked_at?: string | null; sample_event: string | null }

async function prospectByRef(ref: string): Promise<Prospect | null> {
  if (!/^[0-9a-f]{12}$/i.test(ref)) return null
  const db = createAdminClient() as any // eslint-disable-line @typescript-eslint/no-explicit-any
  const { data, error } = await db.from('organiser_prospects').select('*').like('unsubscribe_token', `${ref.toLowerCase()}%`).limit(2)
  if (error || !data || data.length !== 1) return null
  const p = data[0] as Prospect
  if (!p.clicked_at) {
    const { error: upErr } = await db.from('organiser_prospects').update({ clicked_at: new Date().toISOString() }).eq('id', p.id).is('clicked_at', null)
    if (!upErr) {
      await alertAdmin(`Promoter opened their sign-up link: ${p.name ?? p.email ?? 'a promoter'}${p.city ? ` (${p.city})` : ''}`, [
        `${p.name ?? 'A promoter'} (${p.email ?? 'no email'}) has just opened their personal "list your event" link.`,
        p.sample_event ? `We found them through: ${p.sample_event}` : null,
        'If they don\'t list in the next day or so, a short personal note usually helps. Reply to this email to write to them.',
        'https://www.theshowfinder.com/admin/organisers',
      ], { replyTo: p.email ?? undefined })
    }
  }
  return p
}

export default async function SellRefPage({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params
  const p = await prospectByRef(ref)
  const cities = CITIES.map(c => c.name).sort()
  const initialCity = cities.find(c => c.toLowerCase() === (p?.city ?? '').toLowerCase())
  const paidLive = ticketsStripeReady() && !ticketsTestMode()
  return (
    <main className="min-h-screen bg-[#F5F5F0]">
      <section className="max-w-2xl mx-auto px-4 sm:px-6 pt-6 sm:pt-10">
        <div className="rounded-2xl bg-[#E8003D] text-white px-5 py-4">
          <p className="text-lg sm:text-xl font-extrabold leading-snug">{p?.name ? `${p.name}: ` : ''}list your next event free</p>
          <p className="mt-1 text-sm text-white/90">About 2 minutes · no card needed · your first event is boosted free{paidLive ? ' · sell tickets and keep 100% of your price' : ''}</p>
        </div>
        <ul className="mt-4 grid grid-cols-2 gap-2 text-sm text-slate-700">
          <li className="rounded-xl bg-white border border-slate-200 p-3"><strong className="block">Free listing</strong>City page, venue page and search</li>
          <li className="rounded-xl bg-white border border-slate-200 p-3"><strong className="block">{paidLive ? 'Paid as you sell' : 'Free tickets'}</strong>{paidLive ? 'Straight to your bank. Buyers pay a small fee' : 'QR tickets and a door scanner, free'}</li>
        </ul>
      </section>
      <section className="max-w-2xl mx-auto px-4 sm:px-6 py-6">
        <div className="rounded-3xl bg-white border border-slate-200 shadow-sm p-5 sm:p-8">
          <ListEventForm cities={cities} initialCity={initialCity} initialTicketing={paidLive ? 'paid' : undefined}
            initialName={p?.name ?? undefined} initialEmail={p?.email ?? undefined} />
        </div>
        <p className="mt-6 text-sm text-slate-500 text-center"><Link href="/sell-tickets" className="underline">How selling tickets works</Link> · Questions? <a href="mailto:hello@theshowfinder.com" className="underline">hello@theshowfinder.com</a></p>
      </section>
    </main>
  )
}
