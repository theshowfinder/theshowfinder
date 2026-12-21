// Monday report for Chris (21 Dec 2026: "we should always be monitoring"; page quality plan, step 5). One plain email
// with this week against last week: show pages put forward to Google, ticket clicks, people viewing show and venue
// pages, subscribers, accuracy checks and jobs that failed. Pure module for node --test; the cron collects the numbers.

export interface WeeklyNumbers {
  sitemap: { events: number; venues: number; artists: number; cities: number; news: number; total: number }
  liveShows: number
  ticketClicks: number
  ticketClicksBy: Array<[provider: string, clicks: number]>
  pageViews: number
  subscribers: { active: number; joined: number; left: number; emailsSent: number }
  accuracy: Record<string, number>
  failedJobs: Array<[job: string, failures: number]>
}

function change(now: number, prev: number | undefined): string {
  if (prev == null) return ''
  const d = now - prev
  if (d === 0) return ' (same as last week)'
  const pct = prev > 0 ? ` ${d > 0 ? '+' : ''}${Math.round((d / prev) * 100)}%` : ''
  return ` (${d > 0 ? 'up' : 'down'} ${Math.abs(d).toLocaleString('en-GB')}${pct ? `,${pct}` : ''} on last week)`
}
const n = (x: number) => x.toLocaleString('en-GB')

const ACCURACY_LABELS: Record<string, string> = {
  duplicate_listings: 'shows listed twice',
  no_ticket_link: 'shows in the next 60 days with no ticket link',
  stale_price: 'prices not re-checked for 14 days',
  stale_resale: 'resale badges not re-checked for 3 days',
  title_says_cancelled: 'titles saying cancelled/postponed but still live',
  morning_gigs: 'evening shows listed in the morning',
  dead_headline_stories: 'headline stories whose shows are gone',
  broken_out_links: 'ticket buttons our checker refused',
}

export function weeklyReport(now: WeeklyNumbers, prev: WeeklyNumbers | null, dateLabel: string): { subject: string; lines: string[] } {
  const p = prev ?? undefined
  const lines: string[] = [
    `TheShowFinder weekly report, ${dateLabel}`,
    '',
    'GOOGLE',
    `Pages offered to Google in the sitemap: ${n(now.sitemap.total)}${change(now.sitemap.total, p?.sitemap.total)}`,
    `  Shows ${n(now.sitemap.events)}${change(now.sitemap.events, p?.sitemap.events)} of ${n(now.liveShows)} on the site · venues ${n(now.sitemap.venues)} · artists ${n(now.sitemap.artists)} · town pages ${n(now.sitemap.cities)} · news ${n(now.sitemap.news)}`,
    'Clicks and impressions from Google: Search Console > Performance, last 7 days compared with the previous period.',
    '  Before the 13 Dec drop (5-11 Dec): 1,660 clicks and 114,000 impressions a week, average position 13.',
    '',
    'VISITORS AND TICKETS',
    `Show and venue page views (counted in the browser): ${n(now.pageViews)}${change(now.pageViews, p?.pageViews)}`,
    `Ticket clicks to sellers (tracked, bots excluded): ${n(now.ticketClicks)}${change(now.ticketClicks, p?.ticketClicks)}`,
    ...(now.ticketClicksBy.length ? [`  ${now.ticketClicksBy.map(([k, v]) => `${k} ${n(v)}`).join(' · ')}`] : []),
    '',
    'SUBSCRIBERS',
    `${n(now.subscribers.active)} subscribed${change(now.subscribers.active, p?.subscribers.active)} · ${n(now.subscribers.joined)} joined · ${n(now.subscribers.left)} unsubscribed · ${n(now.subscribers.emailsSent)} emails sent`,
    '',
    'ACCURACY (fixed overnight where certain; the rest is listed here)',
    ...Object.entries(now.accuracy).filter(([, v]) => v > 0).map(([k, v]) => `  ${n(v)} ${ACCURACY_LABELS[k] ?? k}${change(v, p?.accuracy?.[k])}`),
    ...(Object.values(now.accuracy).every(v => !v) ? ['  Nothing to report.'] : []),
    '',
    'JOBS',
    ...(now.failedJobs.length ? now.failedJobs.map(([j, f]) => `  ${j}: failed ${f} time${f === 1 ? '' : 's'} this week`) : ['  Every scheduled job ran without failing this week.']),
  ]
  const clicksWord = p ? `${now.ticketClicks >= p.ticketClicks ? 'up' : 'down'} on last week` : 'first report'
  return { subject: `Weekly report: ${n(now.sitemap.events)} shows in Google's sitemap, ${n(now.ticketClicks)} ticket clicks (${clicksWord})`, lines }
}

/** Count sitemap URLs by section. */
export function countSitemap(xml: string): WeeklyNumbers['sitemap'] {
  const locs = [...xml.matchAll(/<loc>https?:\/\/[^/]+\/([^<]*)<\/loc>/g)].map(m => m[1])
  const by = (prefix: string) => locs.filter(l => l.startsWith(prefix)).length
  return { events: by('events/'), venues: by('venues/'), artists: by('artists/'), cities: by('cities/'), news: by('news/'), total: locs.length }
}
