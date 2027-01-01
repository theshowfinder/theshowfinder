// Checks one response for robots.txt or sitemap.xml (21 Dec 2026, after Google reported robots.txt fetch failures of
// up to 31.6%). Pure, so the rules are unit-tested; the fetching is in cron seo-files-check.

import { sitemapBuiltAt } from './sitemapXml.ts'

export interface FetchResult { status: number; contentType: string; location: string | null; challenged: boolean; body: string; ms: number; error?: string; robotsHeader?: string | null }

/** What is wrong with this robots.txt response, or null when it is fine. */
export function robotsProblem(r: FetchResult): string | null {
  if (r.error) return `fetch failed (${r.error})`
  if (r.challenged) return `security challenge (HTTP ${r.status})`
  if (r.status >= 300 && r.status < 400) return `redirect ${r.status} to ${r.location ?? '?'}`
  if (r.status !== 200) return `HTTP ${r.status}`
  if (!/^text\/plain/i.test(r.contentType)) return `content type ${r.contentType || 'missing'}`
  if (!/^\s*user-agent:\s*\*\s*$/im.test(r.body)) return 'no "User-Agent: *" group'
  if (!/^Sitemap:\s*https:\/\/www\.theshowfinder\.com\/sitemap\.xml\s*$/im.test(r.body)) return 'sitemap line missing'
  // The general group must not block the whole site.
  const general = r.body.split(/^\s*user-agent:\s*\*\s*$/im)[1] ?? ''
  const generalRules = general.split(/^\s*user-agent:/im)[0]
  if (/^\s*disallow:\s*\/\s*$/im.test(generalRules) && !/^\s*allow:\s*\/\s*$/im.test(generalRules)) return 'robots.txt blocks every crawler from the whole site'
  if (/^\s*user-agent:\s*(googlebot|bingbot)\s*$/im.test(r.body)) return 'robots.txt has its own rules for Googlebot or Bingbot (check they are not blocked)'
  return null
}

/** What is wrong with this sitemap.xml response, or null when it is fine. */
/** Alert below this many sitemap URLs. */
export const SITEMAP_MIN_URLS = 5000

/** The sitemap is rebuilt every 24 hours and this check runs every 3. Older than this, rebuilding has stopped. */
export const SITEMAP_MAX_AGE_HOURS = 30

export function sitemapProblem(r: FetchResult): string | null {
  if (r.error) return `fetch failed (${r.error})`
  if (r.challenged) return `security challenge (HTTP ${r.status})`
  if (r.status >= 300 && r.status < 400) return `redirect ${r.status} to ${r.location ?? '?'}`
  if (r.status !== 200) return `HTTP ${r.status}`
  if (!/xml/i.test(r.contentType)) return `content type ${r.contentType || 'missing'}`
  const urls = (r.body.match(/<loc>/g) ?? []).length
  // About 8,900 URLs on 21 Dec 2026. Far fewer means pages were dropped (a failed query, a broken filter).
  if (urls < SITEMAP_MIN_URLS) return `only ${urls} URLs listed`
  return null
}

/**
 * Old content, from the time written inside the file. Its headers can't tell: Vercel's "last-modified" is when a region
 * first fetched the file. From 31 Dec 2026 to 1 Jan 2027 this check passed eight times on a sitemap that had stopped.
 */
export function sitemapStale(xml: string, now = Date.now()): string | null {
  const built = sitemapBuiltAt(xml)
  if (!built) return 'sitemap.xml: does not say when it was built'
  const hours = (now - built.getTime()) / 3_600_000
  return hours > SITEMAP_MAX_AGE_HOURS ? `sitemap.xml: out of date, built ${Math.floor(hours)} hours ago (${built.toISOString()}); it should be rebuilt daily` : null
}

// ── Sitemap size against its own recent history (29 Dec 2026) ─────────────────

/** Sitemap addresses in all and for the big page types, e.g. { total: 18780, events: 11416, venues: 2943, artists: 3291 }. */
export type SitemapCounts = { total: number } & Record<string, number>
export const COUNTED_TYPES = ['events', 'venues', 'artists', 'cities', 'news'] as const

const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].replaceAll('&amp;', '&'))
const typeOf = (url: string) => { try { return new URL(url).pathname.split('/')[1] } catch { return '' } }

export function sitemapCounts(xml: string): SitemapCounts {
  const urls = locs(xml)
  const counts: SitemapCounts = { total: urls.length }
  for (const t of COUNTED_TYPES) counts[t] = 0
  for (const u of urls) { const t = typeOf(u); if (t in counts && t !== 'total') counts[t]++ }
  return counts
}

/** A fall of more than this much against the usual count is reported. One type may move more than the whole. */
export const MAX_TOTAL_DROP = 0.2
export const MAX_TYPE_DROP = 0.4
/** Types with fewer addresses than this move too much from day to day to judge (news, cities). */
const MIN_TYPE_BASELINE = 500

/**
 * Falls against the middle value of recent GOOD runs. Failed runs are not part of the history, so a bad sitemap can't
 * become the new normal; a real, lasting reduction stops being reported once the older runs leave the history.
 */
export function sitemapDrops(now: SitemapCounts, history: SitemapCounts[]): string[] {
  const usual = (key: string) => {
    const seen = history.map(h => h?.[key]).filter((n): n is number => typeof n === 'number').sort((a, b) => a - b)
    return seen.length ? seen[Math.floor(seen.length / 2)] : null
  }
  const out: string[] = []
  for (const key of ['total', ...COUNTED_TYPES]) {
    const was = usual(key)
    if (!was || (key !== 'total' && was < MIN_TYPE_BASELINE)) continue
    const drop = 1 - (now[key] ?? 0) / was
    if (drop > (key === 'total' ? MAX_TOTAL_DROP : MAX_TYPE_DROP)) out.push(`sitemap.xml: ${key === 'total' ? 'addresses' : key} fell ${Math.round(drop * 100)}% (${was} to ${now[key] ?? 0})`)
  }
  return out
}

// ── The pages themselves ─────────────────────────────────────────────────────

/** Always checked. */
export const FIXED_PAGES = ['/', '/events', '/west-end', '/cities/London', '/cities/London/concerts'] as const
/** One page of each, taken from the sitemap, a different one each run. */
export const SAMPLED_TYPES = ['events', 'venues', 'artists', 'news'] as const

/** Two addresses for one page type: the page to check, and a second to confirm with. `turn` moves on every run. */
export function samplePages(xml: string, type: string, turn: number): string[] {
  const urls = locs(xml).filter(u => typeOf(u) === type && new URL(u).pathname.split('/').length === 3)
  if (!urls.length) return []
  // A large step, so neighbouring runs look at unrelated pages rather than two dates of one show.
  const at = (n: number) => new URL(urls[(n * 7919) % urls.length]).pathname
  return [...new Set([at(turn), at(turn + 1_000_003)])]
}

/** Something that went wrong once and was fine on the second try. Kept in the job's history, not alerted on its own. */
export type Passing = { path: string; problem: string }
export const isChallenge = (problem: string) => problem.startsWith('security challenge')

/** One security challenge is noise; this many runs with one, out of a day's eight, is a firewall problem. */
export const CHALLENGED_RUNS_ALERT = 3

type RunSummary = { challenges?: number; challengeEmailed?: boolean } | null
/** Is it time to email about challenges that keep passing on the second try? `lastDay` = earlier runs, 24 hours. */
export function repeatedChallenges(challengesNow: number, lastDay: RunSummary[]): number | null {
  if (!challengesNow || lastDay.some(r => r?.challengeEmailed)) return null   // at most one such email a day
  const runs = 1 + lastDay.filter(r => (r?.challenges ?? 0) > 0).length
  return runs >= CHALLENGED_RUNS_ALERT ? runs : null
}

/** What is wrong with a public page that should be in search, or null when it is fine. */
export function pageProblem(r: FetchResult): string | null {
  if (r.error) return `fetch failed (${r.error})`
  if (r.challenged) return `security challenge (HTTP ${r.status})`
  if (r.status >= 300 && r.status < 400) return `redirect ${r.status} to ${r.location ?? '?'}`
  if (r.status !== 200) return `HTTP ${r.status}`
  if (/noindex/i.test(r.robotsHeader ?? '') || /<meta[^>]+name="(?:robots|googlebot)"[^>]+noindex/i.test(r.body)) return 'marked noindex'
  return null
}
