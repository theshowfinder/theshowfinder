import type { Metadata } from 'next'
import Link from 'next/link'
import InstallButton from './InstallButton'

// How to put TheShowFinder on your phone's home screen like an app (Chris, 2 Dec 2026). Linked from reminder and
// on-sale emails and the small mobile banner. Styling follows the site's simple info pages (ChatGPT owns public styling).
export const metadata: Metadata = {
  title: 'Add TheShowFinder to Your Phone',
  description: 'Put TheShowFinder on your iPhone or Android home screen in a few seconds: one tap to what’s on, presales and on-sale alerts.',
  alternates: { canonical: 'https://www.theshowfinder.com/add-to-phone' },
}

const step = 'flex gap-3 items-start'
const num = 'shrink-0 w-7 h-7 rounded-full bg-[#1A1A2E] text-white text-sm font-extrabold flex items-center justify-center'

export default function AddToPhonePage() {
  return (
    <main className="min-h-screen bg-[#F5F5F0] px-4 py-10">
      <div className="max-w-xl mx-auto space-y-6">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-widest text-[#E8003D]">Like an app, no download</p>
          <h1 className="mt-1 text-3xl font-extrabold text-slate-900">Add TheShowFinder to your phone</h1>
          <p className="mt-2 text-slate-600">One tap from your home screen to what&rsquo;s on near you, this week&rsquo;s on-sales and presales, and your saved shows. It takes about 10 seconds and uses no storage.</p>
        </div>
        <InstallButton />
        <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
          <h2 className="text-lg font-extrabold text-slate-900">iPhone or iPad (Safari)</h2>
          <p className={step}><span className={num}>1</span><span>Open <b>theshowfinder.com</b> in <b>Safari</b>.</span></p>
          <p className={step}><span className={num}>2</span><span>Tap the <b>Share</b> button (the square with an arrow pointing up) at the bottom of the screen.</span></p>
          <p className={step}><span className={num}>3</span><span>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</span></p>
        </section>
        <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
          <h2 className="text-lg font-extrabold text-slate-900">Android (Chrome)</h2>
          <p className={step}><span className={num}>1</span><span>Open <b>theshowfinder.com</b> in <b>Chrome</b>.</span></p>
          <p className={step}><span className={num}>2</span><span>Tap the <b>⋮ menu</b> at the top right.</span></p>
          <p className={step}><span className={num}>3</span><span>Tap <b>Add to Home screen</b> (or <b>Install app</b>), then <b>Add</b>.</span></p>
        </section>
        <section className="rounded-2xl bg-white border border-slate-200 p-5">
          <h2 className="text-lg font-extrabold text-slate-900">Never miss tickets going on sale</h2>
          <p className="mt-1 text-slate-600">On any show page, tap <b>Remind me</b> and we&rsquo;ll email you before tickets go on sale (and for any presale), then again the moment they do, with the link to buy.</p>
          <Link href="/on-sale-this-week" className="mt-4 inline-flex rounded-xl px-5 py-3 text-sm font-extrabold text-white" style={{ backgroundColor: '#E8003D' }}>See what&rsquo;s going on sale this week →</Link>
        </section>
      </div>
    </main>
  )
}
