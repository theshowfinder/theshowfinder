import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resend, FROM_EMAIL } from '@/lib/resend'
import { withJobRun } from '@/lib/jobRuns'
import { sitemapBuiltAt } from '@/lib/sitemapXml'
import {
  FIXED_PAGES, SAMPLED_TYPES, isChallenge, pageProblem, repeatedChallenges, robotsProblem, samplePages, sitemapCounts, sitemapDrops, sitemapProblem, sitemapStale,
  type FetchResult, type Passing, type SitemapCounts,
} from '@/lib/seoFilesCheck'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

// Every 3 hours (vercel.json; every 5 minutes until 23 Dec 2026). EVERY run fetches, the way a crawler would:
//  - robots.txt and sitemap.xml: status, content type, redirects, Vercel security challenges, content, age, and the number of
//    addresses against recent runs (seoFilesCheck.ts);
//  - the main pages, plus one event, venue, artist and news page from the sitemap: they must open, unchallenged, and
//    not be marked noindex. A page that fails is confirmed with a second try (for a sampled type, a second page: a show
//    can be cancelled after the daily sitemap was made, two at once is a fault). One that is fine the second time is
//    kept in the run's summary (`passing`, `challenges`); challenges in 3 runs within a day are emailed, once a day.
// The page checks used to run only in minutes 0-4 of the hour, which a job at minute 17 never reaches (29 Dec 2026).
// Any failure is recorded in job_runs (Admin -> Health) and emailed to ALERT_EMAIL, at most once an hour.
// About 11 light requests a run, 3 at a time, 8 runs a day. Time limits add up to under maxDuration even if all fail.
// Note: these requests come from Vercel's own network, so they show what the site serves, not exactly what the
// firewall does to Googlebot's addresses; Search Console's crawl stats remain the final word on that.
const SITE = 'https://www.theshowfinder.com'
const UA = 'TheShowFinderMonitor/1.0 (+https://www.theshowfinder.com/about)'

async function grab(path: string, { fresh = false, timeoutMs = 6_000 } = {}): Promise<FetchResult> {
  const started = Date.now()
  try {
    const res = await fetch(`${SITE}${path}${fresh ? `?check=${started}` : ''}`, { redirect: 'manual', cache: 'no-store', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(timeoutMs) })
    const body = res.status === 200 ? await res.text() : (await res.text()).slice(0, 2000)
    return {
      status: res.status, contentType: res.headers.get('content-type') ?? '', location: res.headers.get('location'),
      challenged: !!res.headers.get('x-vercel-mitigated') || /Vercel Security Checkpoint/.test(body), body, ms: Date.now() - started, robotsHeader: res.headers.get('x-robots-tag'),
    }
  } catch (e) {
    return { status: 0, contentType: '', location: null, challenged: false, body: '', ms: Date.now() - started, error: e instanceof Error ? e.name === 'TimeoutError' ? `timed out after ${timeoutMs / 1000}s` : e.message : String(e) }
  }
}

/** Checks one page; if it looks wrong, looks once more (at `confirm` when given) before calling it a problem. */
async function checkPage(path: string, confirm = path): Promise<{ problem?: string; passing?: Passing }> {
  const first = pageProblem(await grab(path))
  if (!first) return {}
  const second = pageProblem(await grab(confirm))
  // Fine the second time: not an alert, but never lost. A visitor or crawler met the first answer.
  return second ? { problem: `${path}: ${first}${confirm === path ? '' : ` (also ${confirm}: ${second})`}` } : { passing: { path, problem: first } }
}

/** Address counts from the last week's good runs. Empty when there are none or the database can't be read. */
async function recentCounts(): Promise<SitemapCounts[]> {
  try {
    const db = createAdminClient() as any // eslint-disable-line @typescript-eslint/no-explicit-any
    const { data } = await db.from('job_runs').select('summary').eq('job', 'seo-files-check').eq('status', 'ok')
      .gte('started_at', new Date(Date.now() - 7 * 86_400_000).toISOString()).order('started_at', { ascending: false }).limit(24)
    return ((data ?? []) as Array<{ summary: { sitemapCounts?: SitemapCounts } | null }>).flatMap(r => r.summary?.sitemapCounts ? [r.summary.sitemapCounts] : [])
  } catch { return [] }
}

/** Challenges that pass on the second try are only emailed when they keep happening, and at most once a day. */
async function warnAboutChallenges(challenges: number, passing: Passing[]): Promise<{ challengeEmailed?: true }> {
  if (!challenges) return {}
  try {
    const db = createAdminClient() as any // eslint-disable-line @typescript-eslint/no-explicit-any
    const { data, error } = await db.from('job_runs').select('summary').eq('job', 'seo-files-check').neq('status', 'running')
      .gte('started_at', new Date(Date.now() - 86_400_000).toISOString()).limit(50)
    const runs = error ? null : repeatedChallenges(challenges, ((data ?? []) as Array<{ summary: { challenges?: number; challengeEmailed?: boolean } | null }>).map(r => r.summary))
    if (!runs) return {}
    const text = `Security challenges on public pages in ${runs} checks over the last 24 hours. Each page opened on the second try, so nothing is down, but Google may be meeting the same challenge.\n\nThis time:\n${passing.filter(p => isChallenge(p.problem)).map(p => `${p.path}: ${p.problem}`).join('\n')}\n\nCheck Vercel -> Firewall. This email is sent at most once a day.`
    const sent = await resend.emails.send({ from: FROM_EMAIL, to: process.env.ALERT_EMAIL || 'hello@theshowfinder.com', subject: 'TheShowFinder: repeated security challenges on public pages', text })
    return sent.error ? {} : { challengeEmailed: true }
  } catch { return {} }
}

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const [robots, sitemap] = await Promise.all([grab('/robots.txt', { fresh: true, timeoutMs: 12_000 }), grab('/sitemap.xml', { fresh: true, timeoutMs: 12_000 })])
  const problems = [
    ...(robotsProblem(robots) ? [`robots.txt: ${robotsProblem(robots)}`] : []),
    ...(sitemapProblem(sitemap) ? [`sitemap.xml: ${sitemapProblem(sitemap)}`] : []),
  ]
  const sitemapOk = !sitemapProblem(sitemap)
  const counts = sitemapOk ? sitemapCounts(sitemap.body) : null
  if (counts) problems.push(...sitemapDrops(counts, await recentCounts()))
  // Opening fine is not being fresh: how old the list itself is.
  const stale = sitemapOk ? sitemapStale(sitemap.body) : null
  if (stale) problems.push(stale)

  // Every run, whatever the minute. Three at a time.
  const turn = Math.floor(Date.now() / 3_600_000)
  const pages: string[][] = [
    ...FIXED_PAGES.map(p => [p]),
    ...(sitemapOk ? SAMPLED_TYPES.map(t => samplePages(sitemap.body, t, turn)).filter(p => p.length) : []),
  ]
  const passing: Passing[] = []
  for (let i = 0; i < pages.length; i += 3) {
    const found = await Promise.all(pages.slice(i, i + 3).map(([path, confirm]) => checkPage(path, confirm)))
    for (const f of found) { if (f.problem) problems.push(f.problem); if (f.passing) passing.push(f.passing) }
  }
  // Every run with a security challenge is counted, whether or not the second try got through.
  const challenges = passing.filter(p => isChallenge(p.problem)).length + problems.filter(p => p.includes('security challenge')).length
  if (passing.length) console.warn('[seo-files-check] passed on the second try:', JSON.stringify(passing))
  const timings = { robotsMs: robots.ms, sitemapMs: sitemap.ms, robotsStatus: robots.status, sitemapStatus: sitemap.status, sitemapCounts: counts, sitemapBuiltAt: sitemapOk ? sitemapBuiltAt(sitemap.body)?.toISOString() ?? null : null, pagesChecked: pages.map(p => p[0]), passing, challenges }
  if (!problems.length) return NextResponse.json({ success: true, ...timings, ...(await warnAboutChallenges(challenges, passing)) })

  // Email at most once an hour while problems continue.
  const db = createAdminClient() as any // eslint-disable-line @typescript-eslint/no-explicit-any
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString()
  const { data: recent } = await db.from('job_runs').select('summary').eq('job', 'seo-files-check').gte('started_at', hourAgo).limit(20)
  const emailedRecently = ((recent ?? []) as Array<{ summary: { emailed?: boolean } | null }>).some(r => r.summary?.emailed)
  let emailed = false
  if (!emailedRecently) {
    const to = process.env.ALERT_EMAIL || 'hello@theshowfinder.com'
    const text = `Search engine check failed:\n\n${problems.join('\n')}\n\nGoogle stops crawling the whole site when it can't fetch robots.txt, and drops pages that are missing or marked noindex. Check Vercel -> Firewall and Admin -> Health.`
    const { error } = await resend.emails.send({ from: FROM_EMAIL, to, subject: 'TheShowFinder: search engine check failed', text })
    emailed = !error
  }
  return NextResponse.json({ success: false, error: problems.join('; '), problems, emailed, ...timings })
}

export const GET = withJobRun('seo-files-check', handleGet)
