'use client'

import { useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { CATEGORY_CHOICES, BOOST_PRICE_GBP, PROMOTER_PRICE_GBP } from '@/lib/organiserEvents'
import TicketBuilder from './TicketBuilder'
import RepeatDates from './RepeatDates'

const input = 'w-full min-h-[48px] px-4 rounded-xl border border-slate-300 text-base bg-white'
const label = 'block text-sm font-bold text-slate-800 mb-1'

export default function ListEventForm({ cities, initialCity, initialTicketing, initialName, initialEmail }: { cities: string[]; initialCity?: string; initialTicketing?: 'paid' | 'free'; initialName?: string; initialEmail?: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [boost, setBoost] = useState<'none' | 'boost' | 'promoter'>('boost')
  const [ticketing, setTicketing] = useState<'link' | 'paid' | 'free' | 'none'>(initialTicketing ?? 'link')
  const [startedAt] = useState(() => String(Date.now()))
  const [date, setDate] = useState('')
  const [time, setTime] = useState('19:30')
  const formRef = useRef<HTMLFormElement>(null)
  const [importUrl, setImportUrl] = useState('')
  const [importing, setImporting] = useState(false)
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)

  // "Paste your link": fill the form from the organiser's own event page. They check it all before saving.
  async function importFromLink() {
    if (importing || !importUrl.trim()) return
    setImporting(true); setImportMsg(null)
    const res = await fetch('/api/list-your-event/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: importUrl }) })
    const json = await res.json().catch(() => ({})) as { event?: Record<string, string>; found?: number; error?: string }
    setImporting(false)
    if (!json.event) { setImportMsg({ ok: false, text: json.error ?? 'That didn’t work. Fill the form in below instead.' }); return }
    const e = json.event
    const set = (name: string, value?: string) => {
      const el = formRef.current?.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null
      if (el && value && !el.value) el.value = value
    }
    if (e.date) setDate(e.date)
    if (e.time) setTime(e.time)
    set('title', e.title); set('venue_name', e.venueName); set('city', e.city); set('postcode', e.postcode); set('description', e.description)
    // Ticket link and price fields depend on the ticket choice, so fill them once React has drawn them.
    setTimeout(() => { set('ticket_url', e.ticketUrl); set('price_from', e.priceFrom) }, 0)
    if (e.imageUrl) setImageUrl(e.imageUrl)
    setImportMsg({ ok: true, text: `We filled in ${json.found} thing${json.found === 1 ? '' : 's'} from your page. Check everything below and add anything missing.` })
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setBusy(true); setError(null)
    const res = await fetch('/api/list-your-event', { method: 'POST', body: new FormData(e.currentTarget) })
    const json = await res.json().catch(() => ({})) as { checkoutUrl?: string; next?: string; error?: string }
    if (json.checkoutUrl) { window.location.href = json.checkoutUrl; return }
    if (json.next) { window.location.href = json.next; return }
    setBusy(false); setError(json.error ?? 'Something went wrong. Please try again.')
  }

  const option = (value: typeof boost, title: string, price: string, blurb: string) => (
    <label className={`block rounded-2xl border-2 p-4 cursor-pointer ${boost === value ? 'border-[#E8003D] bg-red-50/40' : 'border-slate-200 bg-white'}`}>
      <input type="radio" name="boost" value={value} checked={boost === value} onChange={() => setBoost(value)} className="sr-only" />
      <span className="flex items-baseline justify-between gap-3">
        <span className="font-extrabold text-slate-900">{title}</span>
        <span className="font-extrabold text-slate-900 whitespace-nowrap">{price}</span>
      </span>
      <span className="block text-sm text-slate-600 mt-1">{blurb}</span>
    </label>
  )

  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-6" encType="multipart/form-data">
      <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 p-4">
        <label className={label} htmlFor="import_url">Already listed somewhere? Paste the link and we&rsquo;ll fill this in</label>
        <div className="flex gap-2">
          <input id="import_url" type="url" inputMode="url" value={importUrl} onChange={e => setImportUrl(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); importFromLink() } }}
            className={input} placeholder="Your Eventbrite, Skiddle or website event page" />
          <button type="button" onClick={importFromLink} disabled={importing || !importUrl.trim()} className="shrink-0 min-h-[48px] px-4 rounded-xl bg-[#1A1A2E] text-white font-bold disabled:opacity-50">{importing ? 'Reading…' : 'Fill in'}</button>
        </div>
        {importMsg && <p role="status" className={`mt-2 text-sm font-semibold ${importMsg.ok ? 'text-green-700' : 'text-red-700'}`}>{importMsg.text}</p>}
      </div>
      <input type="hidden" name="started_at" value={startedAt} />
      <div aria-hidden="true" className="hidden"><label>Leave this empty <input name="company_url" tabIndex={-1} autoComplete="off" /></label></div>

      <fieldset className="space-y-4">
        <legend className="text-lg font-extrabold text-slate-900 mb-1">Your event</legend>
        <div><label className={label} htmlFor="title">Event name</label><input id="title" name="title" required maxLength={120} className={input} placeholder="e.g. Christmas Bliss: 80s, 90s & 00s Party" /></div>
        <div><label className={label} htmlFor="category">What kind of event?</label>
          <select id="category" name="category" required className={input} defaultValue="concert">
            {CATEGORY_CHOICES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={label} htmlFor="date">Date</label><input id="date" name="date" type="date" required className={input} value={date} onChange={e => setDate(e.target.value)} /></div>
          <div><label className={label} htmlFor="time">Start time</label><input id="time" name="time" type="time" required className={input} value={time} onChange={e => setTime(e.target.value)} /></div>
        </div>
        <RepeatDates date={date} time={time} />
        <div><label className={label} htmlFor="venue_name">Venue</label><input id="venue_name" name="venue_name" required maxLength={100} className={input} placeholder="e.g. The Old Bell Hotel" /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={label} htmlFor="city">Town or city</label>
            <input id="city" name="city" required maxLength={60} list="tsf-cities" className={input} defaultValue={initialCity ?? ''} placeholder="e.g. Ilkeston" autoComplete="address-level2" />
            <datalist id="tsf-cities">{cities.map(c => <option key={c} value={c} />)}</datalist></div>
          <div><label className={label} htmlFor="postcode">Venue postcode</label><input id="postcode" name="postcode" required maxLength={10} className={input} placeholder="DE7 5RP" autoComplete="postal-code" /></div>
        </div>
        <p className="text-xs text-slate-500 -mt-2">Anywhere in the UK. Events outside our city pages show on the nearest one, so people nearby still find them.</p>
        <div>
          <p className={label}>How do people get tickets?</p>
          <input type="hidden" name="ticketing" value={ticketing} />
          <div className="grid sm:grid-cols-2 gap-2">
            {([['link', 'On my own ticket site', 'Link to wherever you already sell'], ['paid', 'Sell tickets with TheShowFinder', 'You keep 100% of your ticket price, paid as you sell.'], ['free', 'Free tickets through TheShowFinder', 'For free events with limited space: QR tickets by email, scanned at the door.'], ['none', 'Free entry, no ticket needed', 'People just turn up. We show it as free entry.']] as const).map(([v, t, b]) => (
              <button key={v} type="button" onClick={() => setTicketing(v)} aria-pressed={ticketing === v}
                className={`text-left rounded-2xl border-2 p-3 ${ticketing === v ? 'border-[#E8003D] bg-red-50/40' : 'border-slate-200 bg-white'}`}>
                <span className="block font-extrabold text-slate-900 text-sm">{t}</span>
                <span className="block text-xs text-slate-600 mt-0.5">{b}</span>
              </button>
            ))}
          </div>
        </div>
        {ticketing === 'paid' && (
          <div className="space-y-3">
            <TicketBuilder />
            <div><label className={label} htmlFor="ticket_url">Event web page <span className="font-normal text-slate-500">(optional)</span></label><input id="ticket_url" name="ticket_url" className={input} placeholder="Facebook event or website" /></div>
          </div>
        )}
        {ticketing === 'paid' ? null : ticketing === 'none' ? (
          <div><label className={label} htmlFor="ticket_url">Event web page <span className="font-normal text-slate-500">(optional)</span></label><input id="ticket_url" name="ticket_url" className={input} placeholder="Facebook event or website" /></div>
        ) : ticketing === 'free' ? (
          <div className="grid grid-cols-2 gap-3">
            <div><label className={label} htmlFor="free_capacity">How many tickets for each date?</label><input id="free_capacity" name="free_capacity" type="number" min={1} max={5000} required inputMode="numeric" className={input} placeholder="e.g. 150" /><p className="text-xs text-slate-500 mt-1">How many people the venue can take. When they’re all claimed, the event shows as full.</p></div>
            <div><label className={label} htmlFor="ticket_url">Event web page <span className="font-normal text-slate-500">(optional)</span></label><input id="ticket_url" name="ticket_url" className={input} placeholder="Facebook event or website" /></div>
          </div>
        ) : (
          <div><label className={label} htmlFor="ticket_url">Where people buy tickets or book</label><input id="ticket_url" name="ticket_url" required className={input} placeholder="Link to your ticket or booking page" /></div>
        )}
        {ticketing === 'link' && <div><label className={label} htmlFor="price_from">Tickets from (£, optional)</label><input id="price_from" name="price_from" inputMode="decimal" className={input} placeholder="e.g. 12.50, or 0 if free" /></div>}
        <div><label className={label} htmlFor="description">Tell people about it (optional)</label><textarea id="description" name="description" maxLength={1200} rows={4} className={`${input} py-3`} placeholder="Who’s playing, what to expect, dress code…" /></div>
        {imageUrl ? (
          <div className="flex items-center gap-3">
            <input type="hidden" name="image_url" value={imageUrl} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imageUrl} alt="" className="h-20 w-28 rounded-lg object-cover border border-slate-200" />
            <div className="text-sm"><p className="font-bold text-slate-800">Picture from your page</p><button type="button" onClick={() => setImageUrl(null)} className="underline text-slate-600">Use a different one</button></div>
          </div>
        ) : (
          <div><label className={label} htmlFor="image">Photo or poster (optional, JPG/PNG up to 5MB)</label><input id="image" name="image" type="file" accept="image/png,image/jpeg,image/webp" className="block w-full text-sm" /></div>
        )}
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-lg font-extrabold text-slate-900 mb-1">About you</legend>
        <div><label className={label} htmlFor="organiser_name">Your name or organisation</label><input id="organiser_name" name="organiser_name" required maxLength={80} className={input} defaultValue={initialName ?? ''} placeholder="e.g. Christmas Bliss Events" /></div>
        <div><label className={label} htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="email" className={input} defaultValue={initialEmail ?? ''} /></div>
        <div><label className={label} htmlFor="website">Website (optional)</label><input id="website" name="website" className={input} placeholder="yourwebsite.co.uk" /></div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-lg font-extrabold text-slate-900 mb-1">How many people should see it?</legend>
        <p className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900"><strong>First event with us? We boost it free.</strong> Whichever you pick, your first listing is featured until the night, and you won&rsquo;t be asked to pay.</p>
        {option('boost', 'Boost this event', `£${BOOST_PRICE_GBP.toFixed(2)}`, 'Featured at the top of your city page until the night, plus “This weekend”, our social posts and the weekly email. Most popular.')}
        {option('promoter', 'Promoter plan', `£${PROMOTER_PRICE_GBP.toFixed(2)}/month`, 'Every event you list is boosted, plus your own promoter page. For regular nights. Cancel any time.')}
        {option('none', 'Free listing', '£0', 'On your city page, the venue page and in search, with a button to your tickets.')}
      </fieldset>

      <label className="flex items-start gap-2 text-sm text-slate-600">
        <input type="checkbox" name="terms" value="yes" required className="mt-1" />
        <span>I’m organising or promoting this event, the details are right, and I agree to the <Link href="/terms#event-listings" className="underline">listing terms</Link>.</span>
      </label>

      {error && <p role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
      <button type="submit" disabled={busy} className="w-full min-h-[56px] rounded-xl text-white text-lg font-extrabold disabled:opacity-60" style={{ backgroundColor: '#E8003D' }}>
        {busy ? 'Saving…' : boost === 'none' ? 'List my event free' : boost === 'boost' ? 'List and boost my event' : 'Continue to payment'}
      </button>
    </form>
  )
}
