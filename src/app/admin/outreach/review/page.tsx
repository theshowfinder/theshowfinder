export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { requireAdmin } from '@/lib/admin-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { looksLikeChain } from '@/lib/outreach'
import { advertEmailProblem } from '@/lib/outreachFind'
import PendingButton from '@/components/admin/PendingButton'
import { removeSelectedAction, approveSelectedAction } from '../actions'

// Quick review (Chris, 27 Nov 2026): one compact line per business waiting to be emailed, so a list can be run
// through fast and anything that isn't a fit ticked and removed in one go. Removed businesses are kept as a record
// (status "rejected") and never emailed; nothing is deleted.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any
type Row = { id: string; business_name: string; category: string; city: string; email: string; website: string | null; near_venue: string | null; distance_label: string | null; company_type: string; notes: string | null; created_at: string }

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ status?: string; city?: string; msg?: string; ok?: string }> }) {
  await requireAdmin()
  const sp = await searchParams
  const status = sp.status === 'to_check' ? 'to_check' : 'approved'
  const db = createAdminClient() as Loose
  let q = db.from('outreach_prospects').select('id, business_name, category, city, email, website, near_venue, distance_label, company_type, notes, created_at')
    .eq('status', status).order('city').order('business_name').limit(400)
  if (status === 'approved') q = q.is('sent_via', null)
  if (sp.city) q = q.eq('city', sp.city)
  const [{ data }, { data: cityRows }] = await Promise.all([
    q,
    db.from('outreach_prospects').select('city').eq('status', status).limit(5000),
  ])
  const rows = (data ?? []) as Row[]
  const cityCounts = new Map<string, number>()
  for (const r of (cityRows ?? []) as Array<{ city: string }>) cityCounts.set(r.city, (cityCounts.get(r.city) ?? 0) + 1)
  const cities = [...cityCounts.entries()].sort((a, b) => b[1] - a[1])
  const link = (p: Record<string, string | undefined>) => `/admin/outreach/review?${new URLSearchParams(Object.entries({ status, city: sp.city, ...p }).filter(([, v]) => v) as [string, string][]).toString()}`
  const host = (u: string | null) => { try { return u ? new URL(u).hostname.replace(/^www\./, '') : '' } catch { return '' } }
  // Suggested removals (pre-ticked, listed first): likely chains, things that aren't a bar/restaurant/cafe/pub/hotel,
  // and emails that aren't on the business's own website domain. Chris unticks anything worth keeping.
  const root = (h: string) => h.split('.').slice(-3).join('.').replace(/^[^.]+\.(?=[^.]+\.(co|org|ltd|plc|ac)\.uk$)/, '').replace(/^[^.]+\.(?=[^.]+\.(com|net|uk|org|pub|bar|co)$)/, '')
  const NOT_HOSPITALITY = /\b(church|cathedral|chapel|university|college|school|academy|museum|theatre|cinema|council|trust|charity|foundation|gym|fitness|yoga|salon|barbers?|hair|nails?|beauty|spa|jewel\w*|clinic|dental|pharmacy|bank|estates?|solicitors?|apartments?|aparthotels?|hostel|student|bowling|golf|escape|bouldering|climbing|tours?|cookery|library|nursery|garage)\b/i
  const FOOD_WORDS = /\b(caf[eé]|kitchen|bar|taproom|tap|restaurant|pub|inn|bistro|grill|diner|tavern|brewery|eatery|deli)\b/i
  const FREE = /@(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|aol|btinternet|btconnect|talktalk|sky)\./i
  const why = (r: Row): string[] => {
    const out: string[] = []
    if (looksLikeChain({ name: r.business_name, website: r.website, email: r.email })) out.push('chain?')
    if (NOT_HOSPITALITY.test(r.business_name) && !FOOD_WORDS.test(r.business_name)) out.push('not a bar/restaurant?')
    const site = host(r.website), dom = (r.email.split('@')[1] ?? '').toLowerCase()
    if (site && dom && !FREE.test(r.email) && root(site) !== root(dom) && !site.endsWith(dom) && !dom.endsWith(root(site))) out.push(`email isn't on ${site}`)
    if (/^(people|news|members?|faqs?|website|it|admin|support|sales|marketing|jobs|careers|hr|press|accounts)@/i.test(r.email)) out.push('wrong inbox')
    const problem = advertEmailProblem(r.email)
    if (problem === 'booking inbox') out.push('bookings inbox')
    else if (problem && !out.includes('chain?')) out.push(problem)
    // The company named on their website is a group ("Red Carnation Hotel Group Ltd"): head office decides, not the branch.
    if (/names:[^|\]]*\b(group|holdings|hotels? (ltd|limited|plc)|collection|leisure|inns? (ltd|limited))\b/i.test(r.notes ?? '') || /^\[chain\/group\]/.test(r.notes ?? '')) { if (!out.includes('chain?')) out.push('part of a group') }
    if (r.category === 'Hotel') out.push('hotel')
    return out
  }
  const flagged = new Map(rows.map(r => [r.id, why(r)]))
  // "hotel" on its own is only a label (an independent hotel bar can be a good fit); every other reason pre-ticks.
  const SOFT = new Set(['hotel'])
  const strong = (id: string) => (flagged.get(id) ?? []).some(x => !SOFT.has(x))
  rows.sort((a, b) => Number(strong(b.id)) - Number(strong(a.id)))
  const suggested = rows.filter(r => strong(r.id)).length

  return (
    <div className="min-h-screen bg-slate-50">
      <main className="max-w-6xl mx-auto px-3 py-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-xl font-extrabold text-slate-900">Quick review</h1>
          <Link href="/admin/outreach" className="text-sm font-semibold text-blue-700">← Outreach</Link>
        </div>
        <p className="text-sm text-slate-600">Ones that look wrong are <b>already ticked</b> and listed first (with the reason in yellow). Untick any worth keeping, tick anything else that isn&apos;t a fit, and press <b>Remove ticked</b>. Removed businesses are never emailed and are kept as a record.</p>
        {sp.msg && <div className={`rounded-xl border px-4 py-3 text-sm font-semibold ${sp.ok === '1' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-800'}`}>{sp.msg}</div>}

        <div className="flex flex-wrap gap-2 text-sm">
          {(['approved', 'to_check'] as const).map(s => (
            <Link key={s} href={`/admin/outreach/review?status=${s}`} className={`rounded-full px-3 py-1 font-bold ${status === s ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-700'}`}>
              {s === 'approved' ? 'Approved, waiting to send' : 'Ready to check'}
            </Link>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          <Link href={link({ city: '' })} className={`rounded-full px-2.5 py-1 font-semibold ${!sp.city ? 'bg-rose-600 text-white' : 'bg-white border border-slate-300 text-slate-700'}`}>All cities</Link>
          {cities.map(([c, n]) => (
            <Link key={c} href={link({ city: c })} className={`rounded-full px-2.5 py-1 font-semibold ${sp.city === c ? 'bg-rose-600 text-white' : 'bg-white border border-slate-300 text-slate-700'}`}>{c} {n}</Link>
          ))}
        </div>

        <form className="space-y-2">
          <input type="hidden" name="back" value={link({})} />
          <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-slate-50 py-2">
            <PendingButton formAction={removeSelectedAction} pendingLabel="Removing…" className="rounded-lg bg-red-600 text-white font-bold text-sm px-4 py-2">Remove ticked</PendingButton>
            {status === 'to_check' && <PendingButton formAction={approveSelectedAction} pendingLabel="Approving…" className="rounded-lg bg-green-700 text-white font-bold text-sm px-4 py-2">Approve ticked</PendingButton>}
            <span className="text-sm text-slate-500">{suggested ? <><b className="text-red-700">{suggested} pre-ticked</b> as likely not a fit (untick any to keep) · </> : null}{rows.length} shown{rows.length === 400 ? ' (first 400: pick a city to see the rest)' : ''}</span>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="p-2 w-8"></th><th className="p-2">Business</th><th className="p-2">Email</th><th className="p-2 hidden md:table-cell">Near</th><th className="p-2 hidden lg:table-cell">Notes</th></tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const reasons = flagged.get(r.id) ?? []
                  return (
                    <tr key={r.id} className="border-t border-slate-100 align-top hover:bg-amber-50 has-[:checked]:bg-red-50">
                      <td className="p-2"><input type="checkbox" name="id" value={r.id} defaultChecked={reasons.some(x => !SOFT.has(x))} className="h-5 w-5" aria-label={`Select ${r.business_name}`} /></td>
                      <td className="p-2">
                        <span className="font-bold text-slate-900">{r.business_name}</span>{reasons.map(x => <span key={x} className="ml-1 rounded bg-amber-200 px-1 text-[10px] font-bold uppercase text-amber-900">{x}</span>)}
                        <div className="text-xs text-slate-500">{r.category} · {r.city}{r.website ? <> · <a href={r.website} target="_blank" rel="noreferrer" className="text-blue-600">{host(r.website)}</a></> : null}</div>
                      </td>
                      <td className="p-2 break-all text-slate-700">{r.email}</td>
                      <td className="p-2 hidden md:table-cell text-xs text-slate-600">{r.distance_label ?? r.near_venue ?? ''}</td>
                      <td className="p-2 hidden lg:table-cell text-xs text-slate-500 max-w-xs">{(r.notes ?? '').slice(0, 120)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </form>
      </main>
    </div>
  )
}
