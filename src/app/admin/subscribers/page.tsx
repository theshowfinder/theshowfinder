export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { requireAdmin } from '@/lib/admin-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { setDailyModeAction } from './actions'
import DailyEmailButtons from './DailyEmailButtons'

// Admin -> Subscribers (Chris, 11 Dec 2026: "I need a way to see what we are sending"). Who is on the list, the daily
// email's switch, and every email each person got (email_log, migration 145): open a person to see what was in each.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any

const TZ = 'Europe/London'
const fmtDate = (v: string) => new Date(v).toLocaleDateString('en-GB', { timeZone: TZ, day: 'numeric', month: 'short' })
const fmtWhen = (v: string) => new Date(v).toLocaleString('en-GB', { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const KIND: Record<string, string> = { daily: 'Daily update', welcome: 'Welcome', follow_confirm: 'Follow confirmation', daily_failed: 'Daily update (failed)', daily_preview: 'Samples to hello@' }
const RESEND_MONTHLY = 50_000
/** Server render time (a request-time page, rendered once per request). */
function requestTime(): number { return Date.now() }

interface LogRow { id: number; email: string; kind: string; ref: string | null; subject: string | null; summary: Loose; status: string; sent_at: string }

function Summary({ s }: { s: Loose }) {
  if (!s) return null
  const parts: Array<[string, string[]]> = [
    ['On sale', (s.sales ?? []).map((x: Loose) => `${x.title} (${x.kind === 'presale' ? 'presale' : 'general sale'})`)],
    ['New dates', (s.newDates ?? []).map((a: Loose) => `${a.name}: ${(a.titles ?? []).join('; ')}${a.more ? ` + ${a.more} more` : ''}`)],
    ['News', (s.news ?? []).map((n: Loose) => n.headline)],
    ['On sale this week', (s.onSaleWeek ?? []).map((x: Loose) => x.title)],
    ['Picks', (s.picks ?? []).map((x: Loose) => `${x.title}${x.city ? ` (${x.city})` : ''}`)],
  ]
  if (s.following) parts.push(['Following', [s.following]])
  if (s.error) parts.push(['Error', [s.error]])
  return (
    <div className="mt-2 space-y-1 text-xs text-slate-600">
      {parts.filter(([, v]) => v.length).map(([k, v]) => <p key={k}><span className="font-bold text-slate-800">{k}:</span> {v.join(' · ')}</p>)}
    </div>
  )
}

export default async function AdminSubscribersPage({ searchParams }: { searchParams: Promise<{ email?: string }> }) {
  await requireAdmin()
  const { email: focus } = await searchParams
  const db = createAdminClient() as Loose
  const now = requestTime()
  const monthStart = new Date(new Date().toLocaleString('en-US', { timeZone: TZ }))
  monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0)

  const [subsRes, settingRes, logRes, monthRes, followRes] = await Promise.all([
    db.from('subscribers').select('id, email, city, source, interest, email_frequency, created_at, unsubscribed_at').order('created_at', { ascending: false }).limit(1000),
    db.from('email_settings').select('daily_mode, updated_at').eq('id', 1).maybeSingle(),
    db.from('email_log').select('id, email, kind, ref, subject, summary, status, sent_at').gte('sent_at', new Date(now - 30 * 86_400_000).toISOString()).order('sent_at', { ascending: false }).limit(5000),
    db.from('email_log').select('id', { count: 'exact', head: true }).gte('sent_at', monthStart.toISOString()).neq('kind', 'daily_preview'),
    db.from('follows').select('email').is('unsubscribed_at', null),
  ])
  const migrationMissing = !!settingRes.error || !!logRes.error
  const subs = (subsRes.data ?? []) as Loose[]
  const logs = (logRes.data ?? []) as LogRow[]
  const mode = settingRes.data?.daily_mode ?? 'preview'
  const active = subs.filter(s => !s.unsubscribed_at)
  const weekly = active.filter(s => s.email_frequency === 'weekly').length
  const followCount = new Map<string, number>()
  for (const f of (followRes.data ?? []) as Loose[]) followCount.set(f.email.toLowerCase(), (followCount.get(f.email.toLowerCase()) ?? 0) + 1)
  const byEmail = new Map<string, LogRow[]>()
  for (const l of logs) byEmail.set(l.email, [...(byEmail.get(l.email) ?? []), l])
  const sentSince = (ms: number) => logs.filter(l => l.status === 'sent' && l.kind !== 'daily_preview' && Date.parse(l.sent_at) >= now - ms).length
  const today = sentSince(24 * 3_600_000), week = sentSince(7 * 86_400_000), month = monthRes.count ?? 0
  const focusLogs = focus ? (byEmail.get(focus.toLowerCase()) ?? []) : []
  const focusSub = focus ? subs.find(s => s.email.toLowerCase() === focus.toLowerCase()) : null

  const card = 'bg-white rounded-2xl border border-slate-200 shadow-sm p-6'
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center gap-4 flex-wrap">
        <Link href="/admin" className="text-slate-400 hover:text-slate-600 text-sm">← Admin</Link>
        <h1 className="text-xl font-extrabold text-slate-900">Subscribers</h1>
        <Link href="/admin/unsubscribes" className="text-sm font-semibold text-slate-500 hover:underline ml-auto">Unsubscribes &amp; block list →</Link>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {migrationMissing && (
          <div className="bg-amber-50 border border-amber-300 rounded-2xl p-5 text-sm text-amber-900">Run migration 145 (daily email) in Supabase: the email log and the daily switch are not there yet.</div>
        )}

        <div className={card}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">Daily update email</h2>
              <p className="text-sm text-slate-500 mt-1 max-w-xl">One email a day at most, every morning about 7am: tickets going on sale, new dates from acts they follow (their city first), news about their acts, and picks near them. Weekly people get it on Mondays.</p>
            </div>
            <span className={`text-xs font-bold px-3 py-1.5 rounded-full ${mode === 'live' ? 'bg-green-100 text-green-700' : mode === 'off' ? 'bg-slate-200 text-slate-600' : 'bg-amber-100 text-amber-800'}`}>
              {mode === 'live' ? 'Sending to everyone' : mode === 'off' ? 'Off' : 'Preview: samples to hello@ only'}
            </span>
          </div>
          <form action={setDailyModeAction} className="flex flex-wrap gap-2 mt-4">
            {(['live', 'preview', 'off'] as const).filter(m => m !== mode).map(m => (
              <button key={m} name="mode" value={m} className={`px-4 py-2 rounded-xl text-sm font-bold ${m === 'live' ? 'text-white' : 'bg-white border border-slate-300 text-slate-700'}`} style={m === 'live' ? { backgroundColor: '#E8003D' } : undefined}>
                {m === 'live' ? 'Start sending to everyone' : m === 'preview' ? 'Back to preview' : 'Switch off'}
              </button>
            ))}
          </form>
          <div className="mt-5"><DailyEmailButtons /></div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          {[
            ['Active', active.length.toLocaleString('en-GB'), `${weekly} weekly`],
            ['Unsubscribed', (subs.length - active.length).toLocaleString('en-GB'), ''],
            ['Emails today', today.toLocaleString('en-GB'), 'last 24 hours'],
            ['Last 7 days', week.toLocaleString('en-GB'), ''],
            ['This month', month.toLocaleString('en-GB'), `subscriber emails; Resend plan ${RESEND_MONTHLY.toLocaleString('en-GB')}/month is shared with outreach and other sites`],
          ].map(([k, v, note]) => (
            <div key={k} className={card}>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">{k}</p>
              <p className="text-2xl font-extrabold text-slate-900">{v}</p>
              {note && <p className="text-[11px] text-slate-400 mt-1 leading-snug">{note}</p>}
            </div>
          ))}
        </div>

        {focus && (
          <div className={card}>
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <h2 className="text-lg font-extrabold text-slate-900">{focus}</h2>
              <Link href="/admin/subscribers" className="text-sm text-slate-500 hover:underline">Close</Link>
            </div>
            {focusSub && <p className="text-sm text-slate-500 mt-1">{focusSub.city ?? 'No city'} · {focusSub.email_frequency === 'weekly' ? 'weekly' : 'daily'} · joined {fmtDate(focusSub.created_at)}{focusSub.interest ? ` from ${focusSub.interest}` : ''}{focusSub.unsubscribed_at ? ` · unsubscribed ${fmtDate(focusSub.unsubscribed_at)}` : ''}</p>}
            {focusLogs.length === 0 ? <p className="text-sm text-slate-400 mt-4">No emails logged in the last 30 days (the log started 16 Dec 2026).</p> : (
              <ul className="mt-4 divide-y divide-slate-100">
                {focusLogs.map(l => (
                  <li key={l.id} className="py-3">
                    <p className="text-sm"><span className="text-slate-400">{fmtWhen(l.sent_at)}</span> · <span className="font-semibold text-slate-700">{KIND[l.kind] ?? l.kind}</span> · <span className="text-slate-900">{l.subject}</span></p>
                    <Summary s={l.summary} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden overflow-x-auto">
          <div className="px-6 py-4 border-b border-slate-100"><h2 className="text-sm font-bold text-slate-500 uppercase tracking-wider">Everyone ({subs.length})</h2></div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50 text-left">
                {['Email', 'City', 'Gets', 'Signed up from', 'Joined', 'Last email', '30 days'].map(h => <th key={h} className="px-4 py-3 font-semibold text-slate-600 whitespace-nowrap">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {subs.map(s => {
                const mine = byEmail.get(s.email.toLowerCase()) ?? []
                const last = mine[0]
                return (
                  <tr key={s.id} className={`border-b border-slate-100 last:border-0 ${s.unsubscribed_at ? 'opacity-50' : ''}`}>
                    <td className="px-4 py-3"><Link href={`/admin/subscribers?email=${encodeURIComponent(s.email)}`} className="text-slate-800 font-semibold hover:underline">{s.email}</Link></td>
                    <td className="px-4 py-3 text-slate-500">{s.city ?? '—'}</td>
                    <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{s.unsubscribed_at ? `Unsubscribed ${fmtDate(s.unsubscribed_at)}` : s.email_frequency === 'weekly' ? 'Weekly' : 'Daily'}{followCount.get(s.email.toLowerCase()) ? ` · follows ${followCount.get(s.email.toLowerCase())}` : ''}</td>
                    <td className="px-4 py-3 text-slate-500 max-w-[220px] truncate">{[s.source, s.interest].filter(Boolean).join(': ') || '—'}</td>
                    <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{fmtDate(s.created_at)}</td>
                    <td className="px-4 py-3 text-slate-600 max-w-[280px] truncate">{last ? `${fmtDate(last.sent_at)} · ${last.subject ?? KIND[last.kind] ?? last.kind}` : '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{mine.filter(l => l.status === 'sent').length}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  )
}
