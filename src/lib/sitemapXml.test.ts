import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { SITEMAP_ROUTE, sitemapBuiltAt, sitemapXml } from './sitemapXml.ts'

const next = createRequire(import.meta.url)
const entries = [
  { url: 'https://a.test', lastModified: new Date('2027-01-01T10:00:00Z'), changeFrequency: 'daily' as const, priority: 1 },
  { url: 'https://a.test/x?a=1&amp;b=2', lastModified: '2027-01-01', priority: 0 },
  { url: 'https://a.test/y', images: ['https://a.test/1.jpg', 'https://a.test/2.jpg'], changeFrequency: 'weekly' as const },
  { url: 'https://a.test/z' },
]
const at = new Date('2027-01-01T12:00:00Z')

test('word for word what Next.js writes for the same list, plus the build time', () => {
  const { resolveSitemap } = next('next/dist/build/webpack/loaders/metadata/resolve-route-data.js')
  for (const list of [entries, entries.filter(e => !e.images), []]) assert.equal(sitemapXml(list, at).replace(/<!--.*-->\n/, ''), resolveSitemap(list))
})
test('the build time can be read back; anything else gives none', () => {
  assert.equal(sitemapBuiltAt(sitemapXml(entries, at))?.toISOString(), at.toISOString())
  for (const x of ['', '<urlset/>', '<!-- built yesterday -->']) assert.equal(sitemapBuiltAt(x), null)
})
test('Next.js does not treat the route as a fixed file, as it does /sitemap.xml', () => {
  const { isStaticMetadataFile } = next('next/dist/lib/metadata/is-metadata-route.js')
  assert.equal(isStaticMetadataFile('/sitemap.xml'), true); assert.equal(isStaticMetadataFile(SITEMAP_ROUTE), false)
})
