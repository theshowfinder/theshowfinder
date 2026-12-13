import { requireAdmin } from '@/lib/admin-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { loadVenues, findVenuePairs } from '@/lib/venueMerge'
import { keepFirst, metresApart } from '@/lib/venueDedupe'
import { mergeVenuesAction, notSameVenueAction, addAliasAction } from './actions'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any

// One building, one venue record (13 Dec 2026). Confident pairs are merged every night (cron merge-venues);
// this page shows the ones that need a person, every venue's other names, and recent merges.
export default async function VenuesAdminPage({ searchParams }: { searchParams: Promise<{ msg?: string; q?: string }> }) {
  await requireAdmin()
  const { msg, q = '' } = await searchParams
  const venues = await loadVenues()
  const pairs = findVenuePairs(venues)
  const review = pairs.filter(p => p.verdict === 'maybe' && (p.a.upcoming > 0 || p.b.upcoming > 0))
    .sort((x, y) => (y.a.upcoming + y.b.upcoming) - (x.a.upcoming + x.b.upcoming)).slice(0, 60)
  const sameWaiting = pairs.filter(p => p.verdict === 'same').length
  const term = q.trim().toLowerCase()
  const found = term ? venues.filter(v => (v.name ?? '').toLowerCase().includes(term) || (v.aliases ?? []).some(a => a.toLowerCase().includes(term))).sort((a, b) => b.upcoming - a.upcoming).slice(0, 30) : []
  const { data: merged } = await (createAdminClient() as Loose).from('venues').select('id, name, city, details').not('details->>duplicate_of', 'is', null).order('created_at', { ascending: false }).limit(300)
  const byId = new Map(venues.map(v => [v.id, v]))
  const recent = ((merged ?? []) as Array<{ id: string; name: string; city: string; details: Record<string, string> }>)
    .sort((a, b) => (b.details.merged_at ?? '').localeCompare(a.details.merged_at ?? '')).slice(0, 25)
  const card = 'bg-white rounded-2xl border border-slate-200 p-5'
  const label = (v: (typeof venues)[number]) => `${v.name} · ${v.upcoming} upcoming${v.postcode ? ` · ${v.postcode}` : ''}${v.ticketmaster_id ? ' · Ticketmaster' : ''}`

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-900">Venues</h1>
        <p className="text-sm text-slate-600">One building, one venue record. Records whose names only differ by the town, &quot;The&quot;, &quot;&amp;&quot;/&quot;and&quot;, punctuation, an address or a bracketed other name are merged every night ({sameWaiting} waiting for tonight&apos;s run). Their shows move to one page and the other spellings are saved as aliases, so feeds that use them land on the right record.</p>
      </div>
      {msg && <p className="rounded-xl bg-green-50 border border-green-200 px-4 py-3 text-sm font-semibold text-green-800">{msg}</p>}

      <section className={card}>
        <h2 className="font-extrabold text-slate-900 mb-1">Same place? ({review.length})</h2>
        <p className="text-sm text-slate-500 mb-4">Same postcode or within 150 m, and similar names. Could be one venue written two ways, or two rooms / neighbours. Busiest first.</p>
        {review.length === 0 ? <p className="text-sm text-slate-500">Nothing to check.</p> : (
          <ul className="divide-y divide-slate-100">
            {review.map(({ a, b }) => {
              const [keep, dup] = keepFirst(a, b)
              const m = metresApart(a, b)
              return (
                <li key={`${a.id}-${b.id}`} className="py-3 flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-[260px] text-sm">
                    <p className="font-bold text-slate-900">{label(keep)}</p>
                    <p className="text-slate-700">{label(dup)}</p>
                    <p className="text-xs text-slate-400">{keep.city}{m !== null ? ` · ${Math.round(m)} m apart` : ''}</p>
                  </div>
                  <form action={mergeVenuesAction}><input type="hidden" name="keep" value={keep.id} /><input type="hidden" name="dup" value={dup.id} />
                    <button className="text-xs font-bold rounded-full px-3 py-1.5 bg-slate-900 text-white">Same venue: merge into the first</button></form>
                  <form action={notSameVenueAction}><input type="hidden" name="a" value={a.id} /><input type="hidden" name="b" value={b.id} />
                    <button className="text-xs font-bold rounded-full px-3 py-1.5 bg-slate-100 text-slate-700">Different places</button></form>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className={card}>
        <h2 className="font-extrabold text-slate-900 mb-3">Find a venue and its other names</h2>
        <form className="flex gap-2 mb-4"><input name="q" defaultValue={q} placeholder="e.g. M&S Bank Arena" className="flex-1 border border-slate-300 rounded-xl px-3 py-2 text-sm" /><button className="text-sm font-bold rounded-xl px-4 py-2 bg-slate-900 text-white">Search</button></form>
        {term && found.length === 0 && <p className="text-sm text-slate-500">No venue found.</p>}
        <ul className="divide-y divide-slate-100">
          {found.map(v => (
            <li key={v.id} className="py-3 text-sm">
              <p className="font-bold text-slate-900">{v.name} <span className="font-normal text-slate-500">· {v.city} · {v.upcoming} upcoming</span> {v.slug && <a href={`/venues/${v.slug}`} target="_blank" rel="noreferrer" className="text-xs text-blue-600">page ↗</a>}</p>
              <p className="text-slate-600">Also known as: {(v.aliases ?? []).length ? v.aliases!.join(' · ') : <span className="text-slate-400">none yet</span>}</p>
              <form action={addAliasAction} className="flex gap-2 mt-2"><input type="hidden" name="venue" value={v.id} /><input type="hidden" name="q" value={q} />
                <input name="alias" placeholder="Add another name" className="flex-1 border border-slate-300 rounded-lg px-2 py-1 text-xs" /><button className="text-xs font-bold rounded-lg px-3 py-1 bg-slate-100">Add</button></form>
            </li>
          ))}
        </ul>
      </section>

      <section className={card}>
        <h2 className="font-extrabold text-slate-900 mb-3">Recently merged</h2>
        {recent.length === 0 ? <p className="text-sm text-slate-500">None yet.</p> : (
          <ul className="text-sm space-y-1">
            {recent.map(r => <li key={r.id}><span className="text-slate-500">{r.name}</span> → <span className="font-semibold">{byId.get(r.details.duplicate_of)?.name ?? 'kept venue'}</span> <span className="text-xs text-slate-400">({r.city})</span></li>)}
          </ul>
        )}
      </section>
    </div>
  )
}
