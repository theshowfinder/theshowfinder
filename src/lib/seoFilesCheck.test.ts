import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageProblem, repeatedChallenges, robotsProblem, samplePages, sitemapCounts, sitemapDrops, sitemapProblem, type FetchResult } from './seoFilesCheck.ts'
import { readFileSync } from 'node:fs'

const ok = (body: string, over: Partial<FetchResult> = {}): FetchResult => ({ status: 200, contentType: 'text/plain; charset=utf-8', location: null, challenged: false, body, ms: 50, ...over })
const robots = readFileSync('public/robots.txt', 'utf8')

test('robots.txt: the real file passes; failures are named', () => {
  assert.equal(robotsProblem(ok(robots)), null)
  assert.equal(robotsProblem(ok('', { status: 403, challenged: true, contentType: 'text/html' })), 'security challenge (HTTP 403)')
  assert.equal(robotsProblem(ok('', { status: 308, location: 'https://theshowfinder.com/robots.txt' })), 'redirect 308 to https://theshowfinder.com/robots.txt')
  assert.equal(robotsProblem(ok(robots, { contentType: 'text/html' })), 'content type text/html')
  assert.equal(robotsProblem(ok(robots.replace(/^Sitemap:.*$/m, ''))), 'sitemap line missing')
  assert.equal(robotsProblem(ok(robots.replace(/^Allow: \/$/m, 'Disallow: /'))), 'robots.txt blocks every crawler from the whole site')
  assert.equal(robotsProblem(ok('', { error: 'timeout' })), 'fetch failed (timeout)')
})

test('sitemap: XML with plenty of URLs', () => {
  const xml = `<?xml version="1.0"?><urlset>${'<url><loc>x</loc></url>'.repeat(6000)}</urlset>`
  assert.equal(sitemapProblem(ok(xml, { contentType: 'application/xml' })), null)
  assert.equal(sitemapProblem(ok('<urlset></urlset>', { contentType: 'application/xml' })), 'only 0 URLs listed')
  assert.equal(sitemapProblem(ok('', { status: 500, contentType: 'text/html' })), 'HTTP 500')
})

const url = (p: string) => `<url><loc>https://www.theshowfinder.com${p}</loc></url>`
const bigSitemap = (n: { events: number; venues: number; artists: number }) => `<?xml version="1.0"?><urlset>${url('')}${Object.entries(n).map(([t, c]) => Array.from({ length: c }, (_, i) => url(`/${t}/x-${i}`)).join('')).join('')}${url('/cities/Leeds')}${url('/cities/Leeds/comedy')}${url('/news/story')}</urlset>`

test('sitemap counts: in all and by page type', () => {
  assert.deepEqual(sitemapCounts(bigSitemap({ events: 6, venues: 3, artists: 2 })), { total: 15, events: 6, venues: 3, artists: 2, cities: 2, news: 1 })
})

test('sitemap drops: reported against the usual size, normal movement is not', () => {
  const c = (total: number, events: number, venues = 2900) => ({ total, events, venues, artists: 3300, cities: 747, news: 217 })
  const history = [c(18780, 11416), c(18700, 11300), c(18900, 11500)]
  assert.deepEqual(sitemapDrops(c(18000, 10800), history), [])
  assert.deepEqual(sitemapDrops(c(14000, 6700), history), ['sitemap.xml: addresses fell 25% (18780 to 14000)', 'sitemap.xml: events fell 41% (11416 to 6700)'])
  assert.deepEqual(sitemapDrops(c(15900, 11416, 20), history), ['sitemap.xml: venues fell 99% (2900 to 20)'], 'one type can vanish without the total falling far')
  assert.deepEqual(sitemapDrops(c(14000, 6700), []), [], 'no history yet: only the fixed minimum applies')
  assert.deepEqual(sitemapDrops({ ...c(18780, 11416), news: 90 }, history), [], 'small types are too jumpy to judge')
})

test('pages: anything that would lose us the page is named', () => {
  const page = (over: Partial<FetchResult> = {}) => ok('<html><meta name="robots" content="index, follow"/></html>', { contentType: 'text/html', ...over })
  assert.equal(pageProblem(page()), null)
  assert.equal(pageProblem(page({ body: '<meta name="robots" content="noindex, follow"/>' })), 'marked noindex')
  assert.equal(pageProblem(page({ robotsHeader: 'noindex' })), 'marked noindex')
  assert.equal(pageProblem(page({ status: 403, challenged: true })), 'security challenge (HTTP 403)')
  assert.equal(pageProblem(page({ status: 200, challenged: true })), 'security challenge (HTTP 200)')
  assert.equal(pageProblem(page({ status: 404 })), 'HTTP 404')
  assert.equal(pageProblem(page({ status: 0, error: 'timed out after 6s' })), 'fetch failed (timed out after 6s)')
})

test('sample pages: two different pages of the type, others each run', () => {
  const xml = bigSitemap({ events: 500, venues: 1, artists: 0 })
  const a = samplePages(xml, 'events', 497_000), b = samplePages(xml, 'events', 497_003)
  assert.equal(a.length, 2)
  assert.ok(a.every(p => p.startsWith('/events/x-')))
  assert.notDeepEqual(a, b)
  assert.deepEqual(samplePages(xml, 'venues', 1), ['/venues/x-0'])
  assert.deepEqual(samplePages(xml, 'artists', 1), [])
})

test('challenges that pass on the second try: emailed on the third run in a day, then not again that day', () => {
  const hit = { challenges: 1 }, clean = { challenges: 0 }
  assert.equal(repeatedChallenges(1, [clean, clean, hit]), null)
  assert.equal(repeatedChallenges(2, [hit, clean, hit, null]), 3)
  assert.equal(repeatedChallenges(1, [hit, hit, { challenges: 1, challengeEmailed: true }]), null)
  assert.equal(repeatedChallenges(0, [hit, hit, hit]), null, 'nothing wrong this time')
})
