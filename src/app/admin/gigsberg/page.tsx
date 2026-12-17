export const dynamic = 'force-dynamic'
export const maxDuration = 300

import Link from 'next/link'
import { requireAdmin } from '@/lib/admin-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { CITIES } from '@/lib/cities'
import { LIVE_EVENT_STATUSES } from '@/lib/eventPools'
import RunMatchingButton from './RunMatchingButton'
import RunCatalogueImportButton from './RunCatalogueImportButton'
import RunSeeTicketsImportButton from './RunSeeTicketsImportButton'
import RunSeeTicketsMatchingButton from './RunSeeTicketsMatchingButton'
import { manualGigsbergCityImportAction, runSeeTicketsCatalogueSyncAction, runSeeTicketsMatchingAction } from './actions'
import {
  getGigsbergAffiliateOrders,
  searchGigsbergAffiliateEvents,
  type GigsbergAffiliateEvent,
} from '@/lib/gigsbergAffiliate'
import { ukToday } from '@/lib/ukTime'
import { money } from '@/lib/gigsbergOrders'

function formatDate(date: string, time?: string) {
  const value = new Date(`${date}${time ? `T${time}` : 'T00:00:00'}`)
  if (Number.isNaN(value.getTime())) return `${date}${time ? ` ${time}` : ''}`
  return value.toLocaleString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric',
    ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
  })
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'The Gigsberg API could not be reached.'
}

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10)
}

async function runInBatches<T, R>(items: T[], size: number, task: (item: T) => Promise<R>) {
  const results: R[] = []
  for (let offset = 0; offset < items.length; offset += size) {
    results.push(...await Promise.all(items.slice(offset, offset + size).map(task)))
  }
  return results
}

export default async function GigsbergAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; city?: string; synced?: string; updated?: string; importCity?: string; nextCity?: string; syncError?: string; manualCity?: string; manualFrom?: string; manualTo?: string; manualFetched?: string; manualSaved?: string; manualErrors?: string; manualError?: string; seeFetched?: string; seeEligible?: string; seeInserted?: string; seeUpdated?: string; seeErrors?: string; seeError?: string; seeMatched?: string; seeReview?: string; seeNoMatch?: string; seeMatchChecked?: string; seeMatchErrors?: string; seeDatePopulated?: string; seeSampleDates?: string; seeSampleKeys?: string }>
}) {
  await requireAdmin()
  const { q = '', city = '', synced, updated, importCity, nextCity, syncError, manualCity, manualFrom, manualTo, manualFetched, manualSaved, manualErrors, manualError, seeFetched, seeEligible, seeInserted, seeUpdated, seeErrors, seeError, seeMatched, seeReview, seeNoMatch, seeMatchChecked, seeMatchErrors, seeDatePopulated, seeSampleDates, seeSampleKeys } = await searchParams
  const query = q.trim()
  const cityQuery = city.trim()
  const db = createAdminClient()

  let events: GigsbergAffiliateEvent[] = []
  let eventError: string | null = null
  let orderTotal: number | null = null
  let orderError: string | null = null

  const normalise = (value: string | null | undefined) => (value ?? '').trim().toLowerCase()
  const nowISO = new Date().toISOString()
  const defaultImportTo = isoDate(new Date(new Date(nowISO).getTime() + 90 * 24 * 60 * 60 * 1000))
  // Count each city separately. A single large events query is subject to
  // Supabase/PostgREST's row cap, which can make later cities falsely appear
  // empty once the response has filled with rows from larger cities.
  const showfinderResults = await runInBatches(CITIES, 8, cityItem =>
    db.from('events_with_venue')
      .select('*', { count: 'exact', head: true })
      .ilike('venue_city', cityItem.name)
      .in('status', LIVE_EVENT_STATUSES)
      .gte('start_date', nowISO) as unknown as Promise<{ count: number | null; error: unknown }>
  )
  const showfinderCounts = new Map<string, number>()
  CITIES.forEach((cityItem, index) => {
    const result = showfinderResults[index]
    showfinderCounts.set(normalise(cityItem.name), result?.error ? 0 : (result?.count ?? 0))
  })

  const catalogueCounts = new Map<string, number>()
  const today = ukToday()
  const catalogueResults = await runInBatches(CITIES, 8, cityItem =>
    db.from('gigsberg_catalogue_events')
      .select('*', { count: 'exact', head: true })
      .ilike('city', cityItem.name)
      .gte('event_date', today) as unknown as Promise<{ count: number | null; error: unknown }>
  )
  CITIES.forEach((cityItem, index) => {
    const result = catalogueResults[index]
    catalogueCounts.set(normalise(cityItem.name), result?.error ? 0 : (result?.count ?? 0))
  })

  // Sales through our links (gigsberg-orders job, migration 146).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: salesData } = await (db as any).from('gigsberg_orders').select('order_key, event_name, quantity, amount, commission, commission_estimated, currency, status, ordered_at, first_seen_at')
    .order('first_seen_at', { ascending: false }).limit(50)
  const sales = (salesData ?? []) as Array<{ order_key: string; event_name: string | null; quantity: number | null; amount: number | null; commission: number | null; commission_estimated: boolean; currency: string | null; status: string | null; ordered_at: string | null; first_seen_at: string }>
  const salesCommission = sales.reduce((t, o) => t + (Number(o.commission) || 0), 0)

  const [eventResult, orderResult] = await Promise.allSettled([
    query || cityQuery
      ? searchGigsbergAffiliateEvents({ name: query || undefined, city: cityQuery || undefined, per_page: 50 })
      : Promise.resolve({ items: [], total: 0, nextPage: null, prevPage: null, lastPage: null }),
    getGigsbergAffiliateOrders({ sort_by: 'order_id', sort_order: 'desc' }),
  ])

  if (eventResult.status === 'fulfilled') events = eventResult.value.items ?? []
  else eventError = errorMessage(eventResult.reason)
  if (orderResult.status === 'fulfilled') orderTotal = orderResult.value.total
  else orderError = errorMessage(orderResult.reason)

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center gap-4">
        <Link href="/admin" className="text-slate-400 hover:text-slate-600 text-sm">← Admin</Link>
        <h1 className="text-xl font-extrabold text-slate-900">Gigsberg Affiliate</h1>
        <span className="text-slate-400 text-sm">Phase 1 monitoring</span>
      </header>

      <main className="max-w-[1500px] mx-auto px-4 sm:px-6 py-8 space-y-6">
        <section className="grid gap-4 sm:grid-cols-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
            <p className="text-xs uppercase tracking-wide font-bold text-slate-400">Affiliate orders</p>
            <p className="text-3xl font-extrabold text-slate-900 mt-2">{orderTotal ?? '—'}</p>
            <p className="text-xs text-slate-500 mt-1">Reported by Gigsberg</p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
            <p className="text-xs uppercase tracking-wide font-bold text-slate-400">Commission rate</p>
            <p className="text-3xl font-extrabold text-slate-900 mt-2">9%</p>
            <p className="text-xs text-slate-500 mt-1">Per approved programme terms</p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
            <p className="text-xs uppercase tracking-wide font-bold text-slate-400">API status</p>
            <p className={`text-3xl font-extrabold mt-2 ${eventError || orderError ? 'text-red-600' : 'text-green-600'}`}>
              {eventError || orderError ? 'Check' : 'Connected'}
            </p>
            <p className="text-xs text-slate-500 mt-1">API key stays server-side</p>
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
          <div className="flex items-baseline justify-between gap-4 flex-wrap">
            <h2 className="text-lg font-extrabold text-slate-900">Sales through our links</h2>
            <p className="text-sm text-slate-500">{sales.length ? `${sales.length} order${sales.length === 1 ? '' : 's'} · ${money(salesCommission, sales[0]?.currency ?? 'GBP')} commission` : 'Checked every 3 hours; you get an email for each new sale.'}</p>
          </div>
          {sales.length === 0 ? <p className="text-sm text-slate-400 mt-3">No sales yet.</p> : (
            <div className="overflow-x-auto mt-4">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-slate-100 text-left">{['When', 'Show', 'Tickets', 'Order', 'Commission', 'Status'].map(h => <th key={h} className="py-2 pr-4 font-semibold text-slate-500">{h}</th>)}</tr></thead>
                <tbody>
                  {sales.map(o => (
                    <tr key={o.order_key} className="border-b border-slate-100 last:border-0">
                      <td className="py-2 pr-4 text-slate-500 whitespace-nowrap">{new Date(o.ordered_at ?? o.first_seen_at).toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' })}</td>
                      <td className="py-2 pr-4 font-semibold text-slate-800">{o.event_name ?? `Order ${o.order_key}`}</td>
                      <td className="py-2 pr-4 text-slate-600">{o.quantity ?? '—'}</td>
                      <td className="py-2 pr-4 text-slate-600">{money(o.amount == null ? null : Number(o.amount), o.currency)}</td>
                      <td className="py-2 pr-4 font-semibold text-green-700">{money(o.commission == null ? null : Number(o.commission), o.currency)}{o.commission_estimated ? <span className="text-xs font-normal text-slate-400"> est.</span> : null}</td>
                      <td className="py-2 pr-4 text-slate-500">{o.status ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {synced && <div className="bg-green-50 border border-green-200 text-green-800 rounded-xl px-5 py-3 text-sm font-semibold">✓ {importCity || 'City'} import complete: {synced} current/future UK events fetched, {updated ?? synced} records saved. Existing catalogue records were preserved. Next city: {nextCity || 'the first city in the queue'}.</div>}
        {syncError && <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl px-5 py-3 text-sm">Catalogue import failed: {syncError}</div>}
        {manualFetched && <div className="bg-green-50 border border-green-200 text-green-800 rounded-xl px-5 py-3 text-sm font-semibold">✓ Manual {manualCity} import complete: {manualFetched} events found, {manualSaved ?? 0} records saved{manualErrors && manualErrors !== '0' ? `, ${manualErrors} errors` : ''}.</div>}
        {manualError && <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl px-5 py-3 text-sm">Manual Gigsberg import failed: {manualError}</div>}
        {seeFetched && <div className="bg-green-50 border border-green-200 text-green-800 rounded-xl px-5 py-3 text-sm font-semibold">✓ See Tickets import complete: {seeFetched} feed rows fetched, {seeEligible} UK events in the 24-month window, {seeInserted} new and {seeUpdated} updated records saved{seeErrors && seeErrors !== '0' ? `, ${seeErrors} errors` : ''}.<span className="block mt-1 font-normal">Matching is a separate step below, so the import can finish without timing out.</span><span className="block mt-1 font-normal">Diagnostic: {seeDatePopulated ?? 0} rows have a recognised event date.</span></div>}
        {seeMatchChecked && <div className="bg-teal-50 border border-teal-200 text-teal-800 rounded-xl px-5 py-3 text-sm font-semibold">✓ See Tickets matching complete: {seeMatchChecked} checked, {seeMatched ?? 0} auto-matched, {seeReview ?? 0} awaiting review, {seeNoMatch ?? 0} with no match{seeMatchErrors && seeMatchErrors !== '0' ? `, ${seeMatchErrors} errors` : ''}.</div>}
        {seeError && <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl px-5 py-3 text-sm">See Tickets import failed: {seeError}</div>}

        <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">Catalogue import</h2>
            <p className="text-sm text-slate-500 mt-1">Import the next UK city across the rolling 24-month window. Existing catalogue decisions are preserved.</p>
          </div>
          <RunCatalogueImportButton />
          <RunSeeTicketsImportButton action={runSeeTicketsCatalogueSyncAction} />
          <RunSeeTicketsMatchingButton action={runSeeTicketsMatchingAction} />
          <RunMatchingButton />
          <Link href="/admin/see-tickets" className="text-blue-600 font-semibold text-sm hover:underline">See Tickets inventory →</Link>
          <Link href="/admin/gigsberg/matches" className="text-blue-600 font-semibold text-sm hover:underline">Review catalogue →</Link>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
          <h2 className="text-lg font-extrabold text-slate-900">Manual city import</h2>
          <p className="text-sm text-slate-500 mt-1 mb-5">Pull Gigsberg events for one UK city and a specific date range immediately. Up to 24 months can be requested.</p>
          <form action={manualGigsbergCityImportAction} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 items-end">
            <label className="text-sm font-semibold text-slate-600">City<select name="city" required defaultValue={manualCity ?? ''} className="block w-full mt-1 border border-slate-300 rounded-lg px-3 py-2"><option value="">Choose a city</option>{CITIES.map(item => <option key={item.name}>{item.name}</option>)}</select></label>
            <label className="text-sm font-semibold text-slate-600">From<input type="date" name="from" required defaultValue={manualFrom ?? isoDate(new Date())} className="block w-full mt-1 border border-slate-300 rounded-lg px-3 py-2" /></label>
            <label className="text-sm font-semibold text-slate-600">To<input type="date" name="to" required defaultValue={manualTo ?? defaultImportTo} className="block w-full mt-1 border border-slate-300 rounded-lg px-3 py-2" /></label>
            <button type="submit" className="bg-emerald-700 text-white font-bold rounded-lg px-5 py-2.5">Import city events</button>
          </form>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
          <div className="flex items-baseline justify-between gap-4 mb-4">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">UK city coverage</h2>
              <p className="text-sm text-slate-500 mt-1">Future Ticketmaster events compared with the current Gigsberg catalogue.</p>
            </div>
            <span className="text-xs text-slate-400">Low counts need checking</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-sm">
              <thead><tr className="border-b border-slate-100 text-left"><th className="py-2 font-semibold text-slate-500">City</th><th className="py-2 font-semibold text-slate-500">Ticketmaster events</th><th className="py-2 font-semibold text-slate-500">Gigsberg catalogue</th><th className="py-2 font-semibold text-slate-500">Status</th></tr></thead>
              <tbody>{CITIES.map(cityItem => {
                const showfinderCount = showfinderCounts.get(normalise(cityItem.name)) ?? 0
                const catalogueCount = catalogueCounts.get(normalise(cityItem.name)) ?? 0
                const status = showfinderCount === 0 && catalogueCount > 0 ? 'Needs import/matching' : catalogueCount === 0 ? 'No Gigsberg data' : 'Covered'
                return <tr key={cityItem.name} className="border-b border-slate-100 last:border-0"><td className="py-2 font-semibold text-slate-800"><Link href={`/admin/gigsberg/coverage?city=${encodeURIComponent(cityItem.name)}`} className="hover:text-blue-700">{cityItem.emoji} {cityItem.name}</Link></td><td className="py-2 text-slate-600">{showfinderCount}</td><td className="py-2 text-slate-600">{catalogueCount}</td><td className={`py-2 font-semibold ${status === 'Covered' ? 'text-green-700' : 'text-amber-700'}`}><Link href={`/admin/gigsberg/coverage?city=${encodeURIComponent(cityItem.name)}`} className="hover:underline">{status}</Link></td></tr>
              })}</tbody>
            </table>
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">Find a Gigsberg event</h2>
            <p className="text-sm text-slate-500 mt-1">Search the marketplace before we automate matching to Showfinder events.</p>
          </div>
          <form method="get" className="grid gap-2 sm:grid-cols-[1fr_1fr_auto_auto]">
            <input name="q" defaultValue={query} placeholder="Artist or event name" aria-label="Artist or event name" className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
            <input name="city" defaultValue={cityQuery} placeholder="City" aria-label="City" className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
            <button type="submit" className="font-bold text-white px-5 py-2 rounded-lg text-sm" style={{ backgroundColor: '#E8003D' }}>Search</button>
            {(query || cityQuery) && <Link href="/admin/gigsberg" className="text-center border border-slate-300 text-slate-600 font-semibold px-5 py-2 rounded-lg text-sm">Clear</Link>}
          </form>
          {eventError && <p className="bg-red-50 border border-red-200 text-red-800 rounded-lg px-4 py-3 text-sm">{eventError}</p>}
          {orderError && <p className="bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-4 py-3 text-sm">Orders unavailable: {orderError}</p>}
        </section>

        {(query || cityQuery) && (
          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
            <table className="w-full min-w-[1100px] text-sm">
              <thead><tr className="border-b border-slate-100 bg-slate-50 text-left">
                <th className="px-4 py-3 font-semibold text-slate-600">Event</th>
                <th className="px-4 py-3 font-semibold text-slate-600">Date</th>
                <th className="px-4 py-3 font-semibold text-slate-600">Venue / city</th>
                <th className="px-4 py-3 font-semibold text-slate-600">Performer</th>
                <th className="px-4 py-3 font-semibold text-slate-600">Affiliate link</th>
              </tr></thead>
              <tbody>
                {events.map(event => <tr key={event.id} className="border-b border-slate-100 last:border-0 align-top">
                  <td className="px-4 py-4 font-bold text-slate-900">{event.name}<p className="text-xs text-slate-400 mt-1">Gigsberg ID {event.id}</p></td>
                  <td className="px-4 py-4 text-slate-600 whitespace-nowrap">{formatDate(event.date, event.time)}</td>
                  <td className="px-4 py-4 text-slate-600">{event.venue || '—'}<p className="text-xs text-slate-400 mt-1">{event.city || event.country || '—'}</p></td>
                  <td className="px-4 py-4 text-slate-600">{[event.performer1, event.performer2].filter(Boolean).join(' / ') || '—'}</td>
                  <td className="px-4 py-4"><a href={event.url} target="_blank" rel="noreferrer" className="text-blue-600 font-semibold hover:underline">Open tracked link →</a></td>
                </tr>)}
              </tbody>
            </table>
            {events.length === 0 && !eventError && <p className="p-10 text-center text-slate-500">No Gigsberg events matched that search.</p>}
          </section>
        )}
      </main>
    </div>
  )
}
