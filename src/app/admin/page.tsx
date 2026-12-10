export const dynamic = 'force-dynamic'
export const maxDuration = 60

import Link from 'next/link'
import { requireAdmin } from '@/lib/admin-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllPages, fetchAllPagesParallel } from '@/lib/pagedFetch'
import { LIVE_EVENT_STATUSES } from '@/lib/listedEvents'
import { ukToday } from '@/lib/ukTime'
import { logoutAction, createSocialPackForStoryAction } from './actions'
import PendingButton from '@/components/admin/PendingButton'
import { loadTodo } from '@/lib/adminTodo'

// The admin home: the morning check, and the only page needed each day. Did every step of the overnight run work, how many shows carry 3 / 2 / 1 seller links,
// and how many decisions are waiting. The steps run in this order (vercel.json): fetch -> match -> merge -> create ->
// merge -> refresh -> news and emails -> health report.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any
type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

const STEPS: Array<{ step: string; jobs: Array<[string, string]> }> = [
  { step: 'Fetch', jobs: [['sync-ticketmaster-sweep', 'Ticketmaster'], ['sync-gigsberg-sweep', 'Gigsberg'], ['sync-see-tickets', 'See Tickets'], ['sync-council-events', 'Local listings'], ['sync-onsale', 'On-sale dates']] },
  { step: 'Match', jobs: [['match-gigsberg', 'Gigsberg'], ['match-see-tickets', 'See Tickets']] },
  { step: 'Merge duplicates', jobs: [['merge-duplicates', 'Merge']] },
  { step: 'Create new shows', jobs: [['import-feed-events', 'From Gigsberg / See Tickets']] },
  { step: 'Refresh', jobs: [['refresh-listings', 'Listings and sitemap'], ['indexnow', 'Search engines']] },
  { step: 'News and emails', jobs: [['detect-new-shows', 'New shows and news'], ['event-reminders', 'Reminders'], ['follow-alerts', 'Follow alerts']] },
]

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })
const n = (v: number) => v.toLocaleString('en-GB')

/** The last 26 hours (one overnight run plus a margin), worked out outside render. */
function timeWindow() {
  const now = Date.now()
  return { since: new Date(now - 26 * 3_600_000).toISOString(), nowIso: new Date(now).toISOString(), today: ukToday() }
}

export default async function AdminTodayPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await requireAdmin()
  const db = createAdminClient() as Loose
  const { since, nowIso } = timeWindow()
  const { error: pageError } = await searchParams

  const [runsRes, liveCount, hidden, newByDay] = await Promise.all([
    db.from('job_runs').select('job, started_at, finished_at, status, error, summary').gte('started_at', since).order('started_at', { ascending: false }).limit(500),
    db.from('events').select('id', { count: 'exact', head: true }).gte('start_date', nowIso).in('status', LIVE_EVENT_STATUSES).then((r: Loose) => r.count ?? 0),
    fetchAllPages<{ id: string }>((from, to) => db.from('event_canonical_map').select('id').eq('is_canonical', false).order('id').range(from, to) as Page<{ id: string }>),
    db.from('events').select('source').gte('created_at', since).in('status', LIVE_EVENT_STATUSES).is('merged_into', null).limit(5000),
  ])
  type Story = { id: string; slug: string; headline: string; standfirst: string; image_url: string | null; is_headline: boolean; published_at: string }
  const storiesRes = await db.from('news_stories').select('id, slug, headline, standfirst, image_url, is_headline, published_at').eq('status', 'published').order('published_at', { ascending: false }).limit(12)
  const stories = (storiesRes.data ?? []) as Story[]
  const { data: packRows } = stories.length
    ? await db.from('social_packs').select('id, source_id, status').eq('source_type', 'news_story').in('source_id', stories.map(s => s.id))
    : { data: [] }
  const packFor = new Map(((packRows ?? []) as Array<{ id: string; source_id: string; status: string }>).map(p => [p.source_id, p]))
  // Quick links with counts: the pages Chris opens most (Chris, 10 Dec 2026: "easy to get to the things I need").
  const head = { count: 'exact' as const, head: true }
  const cnt = (q: Loose) => q.then((r: Loose) => r.count ?? 0, () => 0)
  const [newsPending, listingsPending, advertisersNew, promoterReplies, advertiserReplies, toCheck] = await Promise.all([
    cnt(db.from('news_candidates').select('id', head).eq('review_status', 'pending')),
    cnt(db.from('event_submissions').select('id', head).eq('status', 'pending').gte('start_date', nowIso)),
    cnt(db.from('advertiser_applications').select('id', head).eq('status', 'new')),
    cnt(db.from('organiser_prospects').select('id', head).eq('status', 'replied')),
    cnt(db.from('outreach_prospects').select('id', head).eq('status', 'replied')),
    cnt(db.from('outreach_prospects').select('id', head).eq('status', 'to_check')),
  ])
  const notPosted = stories.filter(s => packFor.get(s.id)?.status !== 'posted' && packFor.get(s.id)?.status !== 'skipped').length
  const quick: Array<{ href: string; label: string; count: number | null; hint: string }> = [
    { href: '#post-to-social', label: 'Post to social', count: notPosted, hint: 'latest news not posted yet' },
    { href: '/admin/news', label: 'News inbox', count: newsPending, hint: 'stories waiting to publish' },
    { href: '/admin/event-submissions', label: 'Organiser listings', count: listingsPending, hint: 'waiting for approval' },
    { href: '/admin/advertiser-applications', label: 'New advertisers', count: advertisersNew, hint: 'applications' },
    { href: '/admin/outreach', label: 'Outreach replies', count: promoterReplies + advertiserReplies, hint: `${toCheck} to check by hand` },
    { href: '/admin/ticket-sales', label: 'Ticket sales', count: null, hint: 'orders and payouts' },
  ]
  type Ev = { id: string; tickets_url: string | null; see_tickets_affiliate_url: string | null; gigsberg_affiliate_url: string | null; source: string | null }
  const events = await fetchAllPagesParallel<Ev>(liveCount, (from, to) => db.from('events').select('id, tickets_url, see_tickets_affiliate_url, gigsberg_affiliate_url, source').gte('start_date', nowIso).in('status', LIVE_EVENT_STATUSES).order('id').range(from, to) as Page<Ev>)
  const hiddenIds = new Set(hidden.map(h => h.id))
  const listed = events.filter(e => !hiddenIds.has(e.id))
  const isLocal = (e: Ev) => !!e.source && /_council$/.test(e.source)
  const links = (e: Ev) => Number(!!e.tickets_url) + Number(!!e.see_tickets_affiliate_url) + Number(!!e.gigsberg_affiliate_url)
  const sellerShows = listed.filter(e => links(e) > 0)
  const coverage = [3, 2, 1].map(k => ({ k, count: sellerShows.filter(e => links(e) === k).length }))
  const localOnly = listed.filter(e => isLocal(e) && links(e) === 0).length

  type Run = { job: string; started_at: string; finished_at: string | null; status: string; error: string | null }
  const runs = (runsRes.data ?? []) as Run[]
  const latest = (job: string) => runs.find(r => r.job === job) ?? null
  const failures = runs.filter(r => r.status === 'error')
  const newBySource = new Map<string, number>()
  for (const r of (newByDay.data ?? []) as Array<{ source: string | null }>) {
    const k = !r.source ? 'Ticketmaster' : r.source === 'gigsberg' ? 'Gigsberg' : r.source === 'see_tickets' ? 'See Tickets' : /_council$/.test(r.source) ? 'Local listings' : r.source
    newBySource.set(k, (newBySource.get(k) ?? 0) + 1)
  }
  const card = 'bg-white border border-slate-200 rounded-2xl p-5'
  const todo = await loadTodo()
  const tone = { urgent: 'border-red-300 bg-red-50', today: 'border-amber-300 bg-amber-50', soon: 'border-slate-200 bg-white' } as const
  const tag = { urgent: 'URGENT', today: 'TODAY', soon: 'WHEN YOU HAVE TIME' } as const

  return (
    <div className="min-h-screen bg-slate-50">
      <main className="max-w-5xl mx-auto px-4 py-6 space-y-5">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-extrabold text-slate-900">Home</h1>
          <form action={logoutAction}><button type="submit" className="text-sm font-semibold text-red-600">Sign out</button></form>
        </div>
        {pageError && <div className="rounded-xl border px-4 py-3 text-sm font-semibold bg-red-50 border-red-200 text-red-800">{pageError}</div>}

        <section className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {quick.map(q => (
            <Link key={q.label} href={q.href} className="rounded-2xl border border-slate-200 bg-white p-4 hover:border-slate-500">
              <p className="text-sm font-extrabold text-slate-900">{q.label} →</p>
              {q.count !== null && <p className={`text-2xl font-extrabold ${q.count > 0 ? 'text-rose-600' : 'text-slate-300'}`}>{n(q.count)}</p>}
              <p className="text-xs text-slate-500">{q.hint}</p>
            </Link>
          ))}
        </section>

        <section id="post-to-social" className={card}>
          <div className="flex items-center justify-between mb-3">
            <div><h2 className="font-extrabold text-slate-900">Post to social: latest news</h2><p className="text-xs text-slate-500">Newest first. Make the post, then mark it posted on the post page.</p></div>
            <Link href="/news" className="text-sm font-semibold text-slate-500">See on site →</Link>
          </div>
          {stories.length === 0 ? <p className="text-sm text-slate-500">No stories yet.</p> : (
            <ul className="divide-y divide-slate-100">
              {stories.map(s => {
                const pack = packFor.get(s.id)
                return (
                  <li key={s.id} className="py-3 flex gap-3 items-start">
                    {s.image_url
                      ? <span className="w-16 h-16 shrink-0 rounded-lg bg-cover bg-center bg-slate-100" style={{ backgroundImage: `url("${s.image_url}")` }} />
                      : <span className="w-16 h-16 shrink-0 rounded-lg bg-slate-100" />}
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-slate-500">{new Date(s.published_at).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{s.is_headline ? ' · headline' : ''}</p>
                      <a href={`/news/${s.slug}`} target="_blank" rel="noreferrer" className="font-bold text-slate-900 leading-snug hover:underline">{s.headline}</a>
                      <div className="mt-2">
                        {pack
                          ? <Link href={`/admin/social/${pack.id}`} className={`inline-block text-xs font-bold rounded-full px-3 py-1.5 ${pack.status === 'posted' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'}`}>{pack.status === 'posted' ? 'Posted ✓ (open)' : 'Open social post'}</Link>
                          : <form action={createSocialPackForStoryAction.bind(null, s.id)}><PendingButton pendingLabel="Making post…" className="text-xs font-bold rounded-full px-3 py-1.5 bg-slate-900 text-white">Make social post</PendingButton></form>}
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        {/* What needs Chris, most urgent first (Chris, 2 Dec 2026). The same list is emailed each morning (cron admin-digest). */}
        <section className="space-y-3">
          <h2 className="text-lg font-extrabold text-slate-900">{todo.length ? `Needs you (${todo.length})` : 'Nothing needs you right now ✓'}</h2>
          {todo.map(i => (
            <Link key={i.key} href={i.href} className={`block rounded-2xl border p-4 hover:border-slate-500 ${tone[i.urgency]}`}>
              <p className="text-[11px] font-extrabold tracking-widest text-slate-500">{tag[i.urgency]}</p>
              <p className="font-extrabold text-slate-900">{i.title} →</p>
              <p className="text-sm text-slate-600">{i.why}</p>
              {i.details?.length ? <ul className="mt-1 text-sm text-slate-700 list-disc pl-5">{i.details.map(d => <li key={d}>{d}</li>)}</ul> : null}
            </Link>
          ))}
        </section>

        <details className="group">
          <summary className="cursor-pointer text-sm font-bold text-slate-600 py-2">Overnight run and listing numbers</summary>
          <div className="space-y-5 pt-3">
        <section className={card}>
          <h2 className="font-extrabold text-slate-900 mb-1"><Link href="/admin/health" className="float-right text-sm font-semibold text-slate-500">System →</Link>{failures.length === 0 ? 'Every step ran in the last 26 hours' : `${failures.length} run${failures.length === 1 ? '' : 's'} failed in the last 26 hours`}</h2>
          <p className="text-sm text-slate-500 mb-3">Times are UK time. Each step waits for the one before it.</p>
          <div className="divide-y divide-slate-100">
            {STEPS.map(s => (
              <div key={s.step} className="py-2 grid sm:grid-cols-[180px_1fr] gap-2">
                <p className="text-sm font-bold text-slate-800">{s.step}</p>
                <div className="flex flex-wrap gap-2">
                  {s.jobs.map(([job, label]) => {
                    const r = latest(job)
                    const tone = !r ? 'bg-slate-100 text-slate-500' : r.status === 'ok' ? 'bg-emerald-50 text-emerald-800' : r.status === 'running' ? 'bg-amber-50 text-amber-800' : 'bg-red-50 text-red-800'
                    return <span key={job} title={r?.error ?? ''} className={`text-xs font-semibold rounded-full px-3 py-1 ${tone}`}>{label}: {!r ? 'not run' : r.status === 'ok' ? `ok ${clock(r.started_at)}` : r.status === 'running' ? 'running' : `failed ${clock(r.started_at)}`}</span>
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {coverage.map(c => (
            <div key={c.k} className={card}><p className="text-3xl font-extrabold text-slate-900">{n(c.count)}</p><p className="text-sm font-semibold text-slate-700">{c.k === 1 ? 'shows with 1 seller link' : `shows with ${c.k} seller links`}</p></div>
          ))}
          <div className={card}><p className="text-3xl font-extrabold text-slate-900">{n(localOnly)}</p><p className="text-sm font-semibold text-slate-700">local listings, no seller</p></div>
        </section>

        <section>
          <div className={card}>
            <p className="text-3xl font-extrabold text-slate-900">{n(listed.length)}</p>
            <p className="text-sm font-semibold text-slate-700">shows listed</p>
            <p className="text-xs text-slate-500">New in the last 26 hours: {[...newBySource].map(([k, v]) => `${n(v)} ${k}`).join(' · ') || 'none'}</p>
          </div>
        </section>
          </div>
        </details>
      </main>
    </div>
  )
}
