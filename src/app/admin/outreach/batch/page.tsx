export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { requireAdmin } from '@/lib/admin-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { buildOutreachEmail, type Prospect } from '@/lib/outreach'
import { loadOutreachShow } from '@/lib/outreachShow'
import { outreachAreas } from '@/lib/outreachAreas'
import { loadVenueVisitors, visitorsFor } from '@/lib/venueVisitors'
import { BATCH_SIZE, leadScore, leadWarnings } from '@/lib/outreachBatch'
import PendingButton from '@/components/admin/PendingButton'
import { approveBatchAction } from '../actions'

// Batch review (outreach plan, 18 Dec 2026): one area at a time, 20 emails at a time. Chris sees who each email goes
// to and the email itself, fixes a name or address, leaves out anything that isn't right, and approves the batch.
// Only approved emails are sent (Zoho mailboxes, Tuesday to Thursday daytime). Leads appear here once the
// named-contact finder (cron outreach-contacts) has read their website.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any
const COLS = 'id, business_name, category, city, near_venue, distance_label, contact_name, email, website, company_type, status, ref_code, unsubscribe_token, notes'
type Row = Prospect & { website: string | null; notes: string | null }

export default async function BatchPage({ searchParams }: { searchParams: Promise<{ city?: string; msg?: string; ok?: string }> }) {
  await requireAdmin()
  const sp = await searchParams
  const db = createAdminClient() as Loose
  const areas = await outreachAreas(db)
  const area = areas.find(a => a.city === sp.city) ?? areas.find(a => a.checked > 0) ?? areas[0]
  const { data } = area
    ? await db.from('outreach_prospects').select(COLS).eq('status', 'to_check').is('sent_via', null).eq('city', area.city).ilike('notes', '%[contact checked]%').limit(500)
    : { data: [] }
  const visitors = await loadVenueVisitors(db)
  const lead = (r: Row) => ({ ...r, contact_name: r.contact_name ?? null, venueVisitors: visitorsFor(visitors, r.near_venue) })
  const rows = ((data ?? []) as Row[]).sort((a, b) => leadScore(lead(b)) - leadScore(lead(a)) || a.business_name.localeCompare(b.business_name)).slice(0, BATCH_SIZE)
  const shows = await Promise.all(rows.map(r => loadOutreachShow(db, r)))
  const host = (u: string | null) => { try { return u ? new URL(u).hostname.replace(/^www\./, '') : '' } catch { return '' } }
  const contactNote = (n: string | null) => (n ?? '').match(/\[contact checked\] ([^|]*)/)?.[1]?.trim() ?? ''

  return (
    <div className="min-h-screen bg-slate-50">
      <main className="max-w-5xl mx-auto px-3 py-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-xl font-extrabold text-slate-900">Outreach batch{area ? `: ${area.city}` : ''}</h1>
          <Link href="/admin/outreach" className="text-sm font-semibold text-blue-700">← Outreach</Link>
        </div>
        <p className="text-sm text-slate-600">The next {BATCH_SIZE} in this area, best first. Check the name and address, open the email if you want to read it, tick <b>Leave out</b> for anything that isn&apos;t right, then press <b>Approve this batch</b>. Approved emails go out from the Zoho mailboxes, Tuesday to Thursday daytime. Nothing else is sent.</p>
        {sp.msg && <div className={`rounded-xl border px-4 py-3 text-sm font-semibold ${sp.ok === '1' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-800'}`}>{sp.msg}</div>}

        <div className="flex flex-wrap gap-1.5 text-xs">
          {areas.map(a => (
            <Link key={a.city} href={`/admin/outreach/batch?city=${encodeURIComponent(a.city)}`} className={`rounded-full px-2.5 py-1 font-semibold ${area?.city === a.city ? 'bg-rose-600 text-white' : 'bg-white border border-slate-300 text-slate-700'}`}>
              {a.city} · {a.checked} ready of {a.waiting}{a.named ? ` · ${a.named} named` : ''}{a.visitors ? ` · ${a.visitors.toLocaleString('en-GB')} visitors` : ''}
            </Link>
          ))}
        </div>

        {!rows.length ? (
          <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
            {area ? `Nothing ready in ${area.city} yet: the contact finder reads ${area.waiting} websites here in turn (about 30 every half hour).` : 'No leads waiting for review.'}
          </div>
        ) : (
          <form className="space-y-3">
            <input type="hidden" name="city" value={area?.city ?? ''} />
            {rows.map((r, i) => {
              const email = buildOutreachEmail(r, 'first', { show: shows[i], venueVisitors: visitorsFor(visitors, r.near_venue) })
              const warn = leadWarnings({ ...r, contact_name: r.contact_name ?? null })
              const leaveOut = warn.includes('chain?') || warn.includes('hotel')
              return (
                <div key={r.id} className="rounded-xl border border-slate-200 bg-white p-3 has-[.out:checked]:bg-red-50 has-[.out:checked]:border-red-200">
                  <input type="hidden" name="id" value={r.id} />
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900">{i + 1}. {r.business_name}{warn.map(w => <span key={w} className="ml-1 rounded bg-amber-200 px-1 text-[10px] font-bold uppercase text-amber-900">{w}</span>)}</p>
                      <p className="text-xs text-slate-500">{r.category}{r.distance_label ? ` · ${r.distance_label}` : ''}{visitorsFor(visitors, r.near_venue) ? ` · ${visitorsFor(visitors, r.near_venue).toLocaleString('en-GB')} visitors to ${r.near_venue} in 30 days` : ''}{r.website ? <> · <a href={r.website} target="_blank" rel="noreferrer" className="text-blue-600">{host(r.website)}</a></> : null}</p>
                      {contactNote(r.notes) && <p className="text-xs text-slate-500">Found: {contactNote(r.notes)}</p>}
                    </div>
                    <label className="flex items-center gap-1.5 text-sm font-bold text-red-700"><input type="checkbox" name="out" value={r.id} defaultChecked={leaveOut} className="out h-5 w-5" /> Leave out</label>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <label className="text-xs font-semibold text-slate-600">Name to greet<input name={`name_${r.id}`} defaultValue={r.contact_name ?? ''} placeholder="no name: says Hi there" className="mt-0.5 block w-full rounded border border-slate-300 px-2 py-1.5 text-sm" /></label>
                    <label className="text-xs font-semibold text-slate-600">Email address<input name={`email_${r.id}`} defaultValue={r.email} type="email" className="mt-0.5 block w-full rounded border border-slate-300 px-2 py-1.5 text-sm" /></label>
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs font-semibold text-blue-600">Read the email: {email.subject}</summary>
                    <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-50 p-3 text-xs text-slate-700 font-sans">{email.text}</pre>
                    <a href={`/admin/outreach/preview/${r.id}`} target="_blank" rel="noreferrer" className="text-xs font-semibold text-blue-600">Open the full email as they&apos;ll see it →</a>
                  </details>
                </div>
              )
            })}
            <div className="sticky bottom-0 flex flex-wrap items-center gap-3 bg-slate-50 py-3">
              <PendingButton formAction={approveBatchAction} pendingLabel="Approving…" className="rounded-lg bg-green-700 text-white font-bold text-sm px-5 py-2.5">Approve this batch</PendingButton>
              <span className="text-xs text-slate-500">Left-out businesses are never emailed and kept as a record. A name you change here is used in the greeting.</span>
            </div>
          </form>
        )}
      </main>
    </div>
  )
}
