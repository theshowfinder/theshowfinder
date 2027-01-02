// Pure logic for the site health panel and alert emails: decides, from job run history,
// listing staleness and news-feed errors, what needs a human. No '@/' imports so it runs
// under `node --test`.

/** How the record of a run that did only some of its work begins. Not a success, and not a run that did nothing. */
export const PARTLY = 'Partly done: '

/** The longest a job may go without a successful run before it counts as overdue. */
export const JOB_EXPECTATIONS: Record<string, { label: string; maxHoursSinceSuccess: number; addedAt?: string }> = {
  'sync-ticketmaster-sweep':   { label: 'Ticketmaster national sweep',    maxHoursSinceSuccess: 16 },
  'sync-onsale':               { label: 'Ticketmaster on-sale / presale', maxHoursSinceSuccess: 16 },
  'expand-tours':              { label: 'Expand tours',                  maxHoursSinceSuccess: 30 },
  'enrich-artists':            { label: 'Enrich artists',                maxHoursSinceSuccess: 30 },
  'enrich-musicbrainz':        { label: 'MusicBrainz enrichment',        maxHoursSinceSuccess: 30 },
  'sync-gigsberg':             { label: 'Gigsberg sync',                 maxHoursSinceSuccess: 30 },
  'sync-gigsberg-sweep':       { label: 'Gigsberg national sweep',       maxHoursSinceSuccess: 16 },
  'match-gigsberg':            { label: 'Gigsberg matching',             maxHoursSinceSuccess: 30 },
  'check-gigsberg-inventory':  { label: 'Gigsberg inventory check',      maxHoursSinceSuccess: 14 },
  'sync-see-tickets':          { label: 'See Tickets feed',              maxHoursSinceSuccess: 30 },
  'import-feed-events':        { label: 'Import shows from Gigsberg / See Tickets', maxHoursSinceSuccess: 30 },
  'match-see-tickets':         { label: 'See Tickets matching',          maxHoursSinceSuccess: 30 },
  'sync-city-news':            { label: 'City news sync',                maxHoursSinceSuccess: 16 },
  'sync-council-events':       { label: 'Local events (all cities)',    maxHoursSinceSuccess: 6 },
  'sync-venue-spektrix':       { label: 'Theatre shows (Spektrix)',      maxHoursSinceSuccess: 30 },
  'detect-new-shows':          { label: 'New-show detection',            maxHoursSinceSuccess: 16 },
  'refresh-listings':          { label: 'Refresh listings',              maxHoursSinceSuccess: 18 },
  'merge-duplicates':          { label: 'Merge duplicate listings',      maxHoursSinceSuccess: 18 },
  'merge-venues':              { label: 'Merge duplicate venues',        maxHoursSinceSuccess: 18 },
  'geocode-venues':            { label: 'Venue map positions',           maxHoursSinceSuccess: 30 },
  // ticket-outreach and link-send are paused (outreach plan, 18 Dec 2026): not expected to run.
  'link-find':                 { label: 'Backlink outreach finder',      maxHoursSinceSuccess: 80 },
  'link-check':                { label: 'Backlink checker',              maxHoursSinceSuccess: 30 },
  'indexnow':                  { label: 'IndexNow pings',                maxHoursSinceSuccess: 4 },
  'gigsberg-orders':           { label: 'Gigsberg sales',                maxHoursSinceSuccess: 8, addedAt: '2026-12-18T00:00:00Z' },
  'merge-artists':             { label: 'Artist merge',                  maxHoursSinceSuccess: 30, addedAt: '2026-12-18T00:00:00Z' },
  'seo-files-check':           { label: 'robots.txt / sitemap check',    maxHoursSinceSuccess: 4, addedAt: '2026-12-22T00:00:00Z' },
  'facts-check':               { label: 'Facts check',                   maxHoursSinceSuccess: 30, addedAt: '2026-12-20T00:00:00Z' },
  'outreach-contacts':         { label: 'Outreach contact finder',       maxHoursSinceSuccess: 30, addedAt: '2026-12-20T00:00:00Z' },
  'fill-event-photos':         { label: 'Show photos',                   maxHoursSinceSuccess: 30, addedAt: '2026-12-19T00:00:00Z' },
  'daily-update':              { label: 'Daily subscriber email',        maxHoursSinceSuccess: 30, addedAt: '2026-12-17T00:00:00Z' },
  'festival-lineups':          { label: 'Festival line-ups',             maxHoursSinceSuccess: 30 },
  'listing-check':             { label: 'Listings check',                maxHoursSinceSuccess: 30 },
  'organiser-boosts':          { label: 'Organiser boosts',              maxHoursSinceSuccess: 30 },
  'organiser-event-report':    { label: 'Organiser after-event emails',  maxHoursSinceSuccess: 30, addedAt: '2026-12-02T00:00:00Z' },
  'admin-digest':              { label: 'Morning to-do email',           maxHoursSinceSuccess: 30, addedAt: '2026-12-02T00:00:00Z' },
  'weekly-report':             { label: 'Monday weekly report email',    maxHoursSinceSuccess: 24 * 8, addedAt: '2026-12-28T00:00:00Z' },
  'ticket-accounts':           { label: 'Organiser Stripe accounts',     maxHoursSinceSuccess: 8 },
  'organiser-find':            { label: 'Organiser finder (weekdays)',   maxHoursSinceSuccess: 80 },
  'health-check':              { label: 'Health check (this alert job)', maxHoursSinceSuccess: 14 },
}

export interface JobRunRow {
  job: string
  started_at: string
  finished_at: string | null
  status: 'running' | 'ok' | 'error' | string
  error?: string | null
}

export type JobIssue = 'never_ran' | 'overdue' | 'failing' | 'partial' | null

export interface JobStatus {
  job: string
  label: string
  lastRunAt: string | null
  lastSuccessAt: string | null
  lastStatus: 'ok' | 'partial' | 'error' | 'running' | 'none'
  lastError: string | null
  failuresLast24h: number
  hoursSinceSuccess: number | null
  issue: JobIssue
}

/** A run still "running" long after the function limit (5 min) was killed, i.e. failed. */
const STUCK_AFTER_MINUTES = 12

function effectiveStatus(run: JobRunRow, now: Date): 'ok' | 'partial' | 'error' | 'running' {
  if (run.status === 'ok') return 'ok'
  if (run.status === 'error' && run.error?.startsWith(PARTLY)) return 'partial'
  if (run.status === 'error') return 'error'
  const ageMin = (now.getTime() - new Date(run.started_at).getTime()) / 60_000
  return ageMin > STUCK_AFTER_MINUTES ? 'error' : 'running'
}

/**
 * `monitoringSince` is when run history began; a job is only called overdue or "never ran"
 * once monitoring has been on for longer than its allowed gap, so a fresh deploy does not
 * raise alarms for jobs that simply have not had their turn yet.
 */
export function evaluateJobs(
  runs: JobRunRow[],
  now: Date,
  monitoringSince: Date | null,
  expectations: typeof JOB_EXPECTATIONS = JOB_EXPECTATIONS,
): JobStatus[] {
  const byJob = new Map<string, JobRunRow[]>()
  for (const r of runs) byJob.set(r.job, [...(byJob.get(r.job) ?? []), r])
  const dayAgo = now.getTime() - 24 * 3_600_000

  return Object.entries(expectations).map(([job, exp]) => {
    const list = (byJob.get(job) ?? []).sort((a, b) => b.started_at.localeCompare(a.started_at))
    const last = list[0]
    const lastStatus = last ? effectiveStatus(last, now) : 'none'
    // A run that did part of its work did run: it is not overdue as well.
    const success = list.find(r => ['ok', 'partial'].includes(effectiveStatus(r, now)))
    const lastSuccessAt = success?.finished_at ?? success?.started_at ?? null
    const hoursSinceSuccess = lastSuccessAt ? (now.getTime() - new Date(lastSuccessAt).getTime()) / 3_600_000 : null
    const failuresLast24h = list.filter(r => effectiveStatus(r, now) === 'error' && new Date(r.started_at).getTime() >= dayAgo).length
    const monitoredHours = monitoringSince ? (now.getTime() - monitoringSince.getTime()) / 3_600_000 : 0
    // A job added recently is only expected once it has had time to run (addedAt), not from the start of monitoring.
    const addedHours = exp.addedAt ? (now.getTime() - Date.parse(exp.addedAt)) / 3_600_000 : Infinity
    const graceOver = Math.min(monitoredHours, addedHours) > exp.maxHoursSinceSuccess

    let issue: JobIssue = null
    if (lastStatus === 'error') issue = 'failing'
    else if (lastStatus === 'partial') issue = 'partial'
    else if (hoursSinceSuccess !== null && hoursSinceSuccess > exp.maxHoursSinceSuccess && graceOver) issue = 'overdue'
    else if (!last && graceOver) issue = 'never_ran'

    return {
      job,
      label: exp.label,
      lastRunAt: last?.started_at ?? null,
      lastSuccessAt,
      lastStatus,
      lastError: lastStatus === 'error' || lastStatus === 'partial' ? (last?.error ?? 'Run did not finish (timed out?)') : null,
      failuresLast24h,
      hoursSinceSuccess,
      issue,
    }
  })
}

export interface CityStalenessRow {
  city: string
  future_events: number
  stale_14d: number
  stale_30d: number
  stale_60d: number
}

export const STALE_SHARE_ALERT = 0.10        // of ALL future events older than 60 days
export const CITY_STALE_SHARE_ALERT = 0.25   // of one big city's events older than 30 days
export const CITY_MIN_EVENTS = 200

export function stalenessSummary(rows: CityStalenessRow[]) {
  const total = rows.reduce((s, r) => s + Number(r.future_events), 0)
  const stale30 = rows.reduce((s, r) => s + Number(r.stale_30d), 0)
  const stale60 = rows.reduce((s, r) => s + Number(r.stale_60d), 0)
  return { total, stale30, stale60, share30: total ? stale30 / total : 0, share60: total ? stale60 / total : 0 }
}

export interface TmFreshness { future_tm: number; stale_48h: number; lap_completed: boolean; lap_completed_at: string | null }

/** Once a full national sweep has finished, more than this share of TM events older than 48h means it is not keeping up. */
export const TM_STALE_48H_ALERT = 0.03

export interface HealthIssue {
  key: string
  severity: 'high' | 'medium'
  message: string
}

export interface NewsErrorRow { city: string | null; error: string | null; started_at: string }

export function collectIssues(input: {
  jobs: JobStatus[]
  staleness: CityStalenessRow[]
  newsErrors: NewsErrorRow[]
  db?: { max_connections: number; connections: number } | null
  tmFreshness?: TmFreshness | null
  /** The last news run's AI headline problems ("Billy Ocean: HTTP 401") and how many AI headlines it wrote. */
  newsHooks?: { aiHooks: number; problems: string[] } | null
}): HealthIssue[] {
  const issues: HealthIssue[] = []

  // The AI that writes story headlines failing on every story (a revoked key went unnoticed 30 Oct - 9 Nov 2026).
  const h = input.newsHooks
  if (h && h.aiHooks === 0 && h.problems.length >= 3) {
    const auth = h.problems.some(p => /HTTP 40[13]/.test(p))
    issues.push({
      key: 'news-ai-hooks',
      severity: 'high',
      message: auth
        ? `News headlines: the AI service is refusing the API key (${h.problems[0].replace(/^.*?: /, '')}). Replace ANTHROPIC_API_KEY in Vercel and check billing at console.anthropic.com`
        : `News headlines: the AI service failed on all ${h.problems.length} stories in the last run (${h.problems[0]})`,
    })
  }

  const f = input.tmFreshness
  if (f && f.lap_completed && f.future_tm > 0 && f.stale_48h / f.future_tm > TM_STALE_48H_ALERT) {
    issues.push({
      key: 'tm-not-daily',
      severity: 'high',
      message: `${f.stale_48h.toLocaleString('en-GB')} of ${f.future_tm.toLocaleString('en-GB')} Ticketmaster events (${Math.round((f.stale_48h / f.future_tm) * 100)}%) were not refreshed in the last 48 hours even though a full sweep has finished`,
    })
  }

  for (const j of input.jobs) {
    if (j.issue === 'failing') issues.push({ key: `job-failing:${j.job}`, severity: 'high', message: `${j.label} failed on its last run: ${(j.lastError ?? '').slice(0, 140)}` })
    else if (j.issue === 'partial') issues.push({ key: `job-partial:${j.job}`, severity: 'medium', message: `${j.label} did only part of its work on its last run: ${(j.lastError ?? '').replace(PARTLY, '').slice(0, 140)}` })
    else if (j.issue === 'overdue') issues.push({ key: `job-overdue:${j.job}`, severity: 'high', message: `${j.label} has not succeeded for ${Math.round(j.hoursSinceSuccess ?? 0)} hours` })
    else if (j.issue === 'never_ran') issues.push({ key: `job-never:${j.job}`, severity: 'medium', message: `${j.label} has no recorded run` })
  }

  const s = stalenessSummary(input.staleness)
  if (s.share60 > STALE_SHARE_ALERT) {
    issues.push({
      key: 'stale-listings',
      severity: 'medium',
      message: `${s.stale60.toLocaleString('en-GB')} of ${s.total.toLocaleString('en-GB')} future events (${Math.round(s.share60 * 100)}%) have not been refreshed from Ticketmaster in 60+ days`,
    })
  }
  for (const c of input.staleness) {
    if (Number(c.future_events) >= CITY_MIN_EVENTS && Number(c.stale_30d) / Number(c.future_events) > CITY_STALE_SHARE_ALERT) {
      issues.push({
        key: `stale-city:${c.city}`,
        severity: 'medium',
        message: `${c.city}: ${Math.round((Number(c.stale_30d) / Number(c.future_events)) * 100)}% of ${c.future_events} events not refreshed in 30+ days`,
      })
    }
  }

  const byCity = new Map<string, number>()
  for (const e of input.newsErrors) byCity.set(e.city ?? 'unknown', (byCity.get(e.city ?? 'unknown') ?? 0) + 1)
  for (const [city, n] of byCity) {
    if (n >= 2) issues.push({ key: `news-source:${city}`, severity: 'medium', message: `News source "${city}" failed ${n} times in the last 24 hours` })
  }

  if (input.db && input.db.max_connections > 0 && input.db.connections / input.db.max_connections > 0.8) {
    issues.push({ key: 'db-connections', severity: 'high', message: `Database connections ${input.db.connections}/${input.db.max_connections}` })
  }
  return issues
}

export const REPEAT_ALERT_HOURS = 72

/** Email only when something new is wrong, or the same problems have gone unfixed for 3 days. */
export function shouldSendAlert(
  previous: { keys: string[]; emailedAt?: string | null } | null,
  issues: HealthIssue[],
  now: Date,
): boolean {
  if (issues.length === 0) return false
  const prevKeys = new Set(previous?.keys ?? [])
  if (issues.some(i => !prevKeys.has(i.key))) return true
  if (!previous?.emailedAt) return true
  return (now.getTime() - new Date(previous.emailedAt).getTime()) / 3_600_000 >= REPEAT_ALERT_HOURS
}
