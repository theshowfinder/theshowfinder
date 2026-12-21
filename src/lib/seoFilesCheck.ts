// Checks one response for robots.txt or sitemap.xml (21 Dec 2026, after Google reported robots.txt fetch failures of
// up to 31.6%). Pure, so the rules are unit-tested; the fetching is in cron seo-files-check.

export interface FetchResult { status: number; contentType: string; location: string | null; challenged: boolean; body: string; ms: number; error?: string }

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
