import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resend, FROM_EMAIL } from '@/lib/resend'
import { withJobRun } from '@/lib/jobRuns'
import { robotsProblem, sitemapProblem, type FetchResult } from '@/lib/seoFilesCheck'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

// Every 5 minutes (21 Dec 2026, after Google reported robots.txt fetch failures of up to 31.6%): fetches the live
// robots.txt and sitemap.xml from the public address, the way a crawler would, and checks status, content type,
// redirects, Vercel security challenges, content and crawler permissions (seoFilesCheck.ts). Any failure is recorded
// in job_runs (Admin -> Health) and emailed to ALERT_EMAIL, at most once an hour while it continues. Once an hour it
// also checks the homepage, London, /events and /west-end are not marked noindex.
// Note: these requests come from Vercel's own network, so they show what the site serves, not exactly what the
// firewall does to Googlebot's addresses; Search Console's crawl stats remain the final word on that.
const SITE = 'https://www.theshowfinder.com'
const UA = 'TheShowFinderMonitor/1.0 (+https://www.theshowfinder.com/about)'

async function grab(path: string): Promise<FetchResult> {
  const started = Date.now()
  try {
    const res = await fetch(`${SITE}${path}?check=${started}`, { redirect: 'manual', cache: 'no-store', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15_000) })
    const body = res.status === 200 ? await res.text() : (await res.text()).slice(0, 2000)
    return {
      status: res.status, contentType: res.headers.get('content-type') ?? '', location: res.headers.get('location'),
      challenged: !!res.headers.get('x-vercel-mitigated') || /Vercel Security Checkpoint/.test(body), body, ms: Date.now() - started,
    }
  } catch (e) {
    return { status: 0, contentType: '', location: null, challenged: false, body: '', ms: Date.now() - started, error: e instanceof Error ? e.name === 'TimeoutError' ? 'timed out after 15s' : e.message : String(e) }
  }
}

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const [robots, sitemap] = await Promise.all([grab('/robots.txt'), grab('/sitemap.xml')])
  const problems = [
    ...(robotsProblem(robots) ? [`robots.txt: ${robotsProblem(robots)}`] : []),
    ...(sitemapProblem(sitemap) ? [`sitemap.xml: ${sitemapProblem(sitemap)}`] : []),
  ]
  // Once an hour (and after each deployment, within the hour): the key public pages must not be marked noindex.
  if (new Date().getUTCMinutes() < 5) {
    for (const path of ['/', '/cities/London', '/events', '/west-end']) {
      const page = await grab(path)
      if (page.status === 200 && !page.challenged && /<meta[^>]+name="robots"[^>]+noindex/i.test(page.body)) problems.push(`${path}: marked noindex`)
      else if (page.status !== 200 && !page.challenged) problems.push(`${path}: HTTP ${page.status || page.error}`)
    }
  }
  const timings = { robotsMs: robots.ms, sitemapMs: sitemap.ms, robotsStatus: robots.status, sitemapStatus: sitemap.status }
  if (!problems.length) return NextResponse.json({ success: true, ...timings })

  // Email at most once an hour while problems continue.
  const db = createAdminClient() as any // eslint-disable-line @typescript-eslint/no-explicit-any
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString()
  const { data: recent } = await db.from('job_runs').select('summary').eq('job', 'seo-files-check').gte('started_at', hourAgo).limit(20)
  const emailedRecently = ((recent ?? []) as Array<{ summary: { emailed?: boolean } | null }>).some(r => r.summary?.emailed)
  let emailed = false
  if (!emailedRecently) {
    const to = process.env.ALERT_EMAIL || 'hello@theshowfinder.com'
    const text = `Crawler file check failed:\n\n${problems.join('\n')}\n\nGoogle stops crawling the whole site when it can't fetch robots.txt. Check Vercel -> Firewall and Admin -> Health.`
    const { error } = await resend.emails.send({ from: FROM_EMAIL, to, subject: 'TheShowFinder: robots.txt / sitemap check failed', text })
    emailed = !error
  }
  return NextResponse.json({ success: false, error: problems.join('; '), problems, emailed, ...timings })
}

export const GET = withJobRun('seo-files-check', handleGet)
