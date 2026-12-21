import { test } from 'node:test'
import assert from 'node:assert/strict'
import { robotsProblem, sitemapProblem, type FetchResult } from './seoFilesCheck.ts'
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
