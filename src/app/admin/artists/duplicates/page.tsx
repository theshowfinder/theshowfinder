export const dynamic = 'force-dynamic'
export const maxDuration = 60

import Link from 'next/link'
import { requireAdmin } from '@/lib/admin-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { loadArtists } from '@/lib/artistMerge'
import { artistGroups } from '@/lib/artistDedupe'
import { mergeArtistsAction, notSameArtistAction } from './actions'

// Admin -> Artists -> Duplicates. Same-name records are merged automatically each night (merge-artists) when at most
// one of them is a Ticketmaster act. Records with two different Ticketmaster acts behind one name can be two people
// ("Paul Smith"), so they are listed here: merge them (choose the record to keep), or mark them as different acts.
export default async function ArtistDuplicatesPage() {
  await requireAdmin()
  const db = createAdminClient()
  const groups = artistGroups(await loadArtists(db))
  const review = groups.filter(g => !g.auto).slice(0, 100)
  const waiting = groups.filter(g => g.auto).length
  const ids = review.flatMap(g => [g.keep.id, ...g.dups.map(d => d.id)])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: slugRows } = ids.length ? await (db as any).from('artists').select('id, slug').in('id', ids) : { data: [] }
  const slug = new Map<string, string>(((slugRows ?? []) as Array<{ id: string; slug: string }>).map(r => [r.id, r.slug]))

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center gap-4">
        <Link href="/admin/artists" className="text-slate-400 hover:text-slate-600 text-sm">← Artists</Link>
        <h1 className="text-xl font-extrabold text-slate-900">Duplicate artists</h1>
      </header>
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <p className="text-sm text-slate-600">
          {waiting > 0 ? `${waiting} same-name groups will be merged automatically over the next nights. ` : 'Every same-name group has been merged. '}
          These {review.length} need you: each name belongs to more than one Ticketmaster act, which can be two different people.
        </p>
        {review.map(g => {
          const all = [g.keep, ...g.dups]
          return (
            <div key={g.key} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
              <p className="text-xs text-slate-400 mb-3">{g.reason}</p>
              <form action={mergeArtistsAction} className="space-y-2">
                <input type="hidden" name="dups" value={all.map(a => a.id).join(',')} />
                {all.map((a, i) => (
                  <label key={a.id} className="flex items-center gap-3 text-sm">
                    <input type="radio" name="keep" value={a.id} defaultChecked={i === 0} />
                    <span className="font-semibold text-slate-900">{a.name}</span>
                    <span className="text-slate-500">{a.upcoming} upcoming{a.ticketmaster_id ? ' · Ticketmaster' : ''}</span>
                    {slug.get(a.id) && <a href={`/artists/${slug.get(a.id)}`} target="_blank" className="text-xs underline text-slate-400">page ↗</a>}
                  </label>
                ))}
                <div className="flex gap-2 pt-2">
                  <button className="px-4 py-2 rounded-xl text-sm font-bold text-white" style={{ backgroundColor: '#E8003D' }}>Same act: merge into the ticked one</button>
                </div>
              </form>
              <form action={notSameArtistAction} className="mt-2">
                <input type="hidden" name="ids" value={all.map(a => a.id).join(',')} />
                <button className="px-4 py-2 rounded-xl text-sm font-bold bg-white border border-slate-300 text-slate-700">Different acts, leave them</button>
              </form>
            </div>
          )
        })}
      </main>
    </div>
  )
}
