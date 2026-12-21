import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { withJobRun } from '@/lib/jobRuns'
import { alertAdmin } from '@/lib/adminAlert'
import { weeklyReport, countSitemap, type WeeklyNumbers } from '@/lib/weeklyReport'

export const maxDuration = 120
export const dynamic = 'force-dynamic'

// Monday 08:23 UTC (vercel.json): the weekly report email to Chris (src/lib/weeklyReport.ts). Last week's numbers come
// from the previous run's summary in job_runs, so the email can say what went up or down. ?dry=1 builds it without
// sending.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const dry = new URL(request.url).searchParams.get('dry') === '1'
  const db = createAdminClient() as Loose
  const now = new Date()
  const day = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString().slice(0, 10)
  const weekAgoISO = new Date(now.getTime() - 7 * 86_400_000).toISOString()

  const sitemapXml = await fetch('https://www.theshowfinder.com/sitemap.xml', { cache: 'no-store', headers: { 'user-agent': 'TheShowFinder-weekly-report' } }).then(r => r.text()).catch(() => '')
  const [live, clicks, views, subs, joined, left, sent, accuracy, fails] = await Promise.all([
    db.from('events').select('id', { count: 'exact', head: true }).gt('start_date', now.toISOString()).in('status', ['upcoming', 'on_sale', 'sold_out']).is('merged_into', null),
    db.from('outbound_click_daily').select('provider, clicks').eq('outcome', 'tracked').gte('day', day(7)).lt('day', day(0)).limit(5000),
    db.from('venue_views_daily').select('views').gte('day', day(7)).lt('day', day(0)).limit(20000),
    db.from('subscribers').select('id', { count: 'exact', head: true }).is('unsubscribed_at', null),
    db.from('subscribers').select('id', { count: 'exact', head: true }).gte('created_at', weekAgoISO),
    db.from('subscribers').select('id', { count: 'exact', head: true }).gte('unsubscribed_at', weekAgoISO),
    db.from('email_log').select('id', { count: 'exact', head: true }).eq('kind', 'daily').gte('sent_at', weekAgoISO),
    db.rpc('health_accuracy'),
    db.from('job_runs').select('job').eq('status', 'error').gte('started_at', weekAgoISO).limit(2000),
  ])
  const byProvider = new Map<string, number>()
  for (const r of (clicks.data ?? []) as Array<{ provider: string; clicks: number }>) byProvider.set(r.provider, (byProvider.get(r.provider) ?? 0) + Number(r.clicks))
  const failCount = new Map<string, number>()
  for (const r of (fails.data ?? []) as Array<{ job: string }>) failCount.set(r.job, (failCount.get(r.job) ?? 0) + 1)
  const acc = Object.fromEntries(Object.entries((accuracy.data ?? {}) as Record<string, unknown>).map(([k, v]) => [k, Number(v) || 0]))

  const numbers: WeeklyNumbers = {
    sitemap: countSitemap(sitemapXml),
    liveShows: live.count ?? 0,
    ticketClicks: [...byProvider.values()].reduce((a, b) => a + b, 0),
    ticketClicksBy: [...byProvider.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6),
    pageViews: ((views.data ?? []) as Array<{ views: number }>).reduce((a, r) => a + Number(r.views), 0),
    subscribers: { active: subs.count ?? 0, joined: joined.count ?? 0, left: left.count ?? 0, emailsSent: sent.count ?? 0 },
    accuracy: acc,
    failedJobs: [...failCount.entries()].sort((a, b) => b[1] - a[1]),
  }

  // Last week's numbers: the previous successful run's summary.
  const { data: prevRun } = await db.from('job_runs').select('summary').eq('job', 'weekly-report').eq('status', 'ok')
    .lt('started_at', new Date(now.getTime() - 3 * 86_400_000).toISOString()).order('started_at', { ascending: false }).limit(1).maybeSingle()
  const prev = (prevRun?.summary?.numbers ?? null) as WeeklyNumbers | null

  const report = weeklyReport(numbers, prev, now.toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric' }))
  if (!dry) await alertAdmin(report.subject, report.lines)
  return NextResponse.json({ success: true, dry, sent: !dry, numbers })
}

export const GET = withJobRun('weekly-report', handleGet)
