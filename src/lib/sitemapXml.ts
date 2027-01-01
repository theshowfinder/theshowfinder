import type { MetadataRoute } from 'next'

/**
 * Where /sitemap.xml is really made. next.config.ts shows this route at /sitemap.xml.
 *
 * It can't be app/sitemap.ts, or any route whose own address is /sitemap.xml: Next.js 16.2 gives Vercel such a route as a
 * fixed file (next/dist/build/adapter/build-complete.js, isStaticMetadataFile), and then the daily rebuild and every
 * refresh asked for by a job do nothing. The live sitemap only changed when the site was released (found 1 Jan 2027).
 * tests/release/build-output.mjs stops a release that brings this back.
 */
export const SITEMAP_ROUTE = '/feeds/all-pages.xml'

const iso = (d: string | Date) => d instanceof Date ? d.toISOString() : d

/** The same XML Next.js writes for app/sitemap.ts (sitemapXml.test.ts compares them), plus the time it was made. */
export function sitemapXml(entries: MetadataRoute.Sitemap, builtAt: Date): string {
  const images = entries.some(e => e.images?.length)
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- built ${builtAt.toISOString()} -->\n`
    + `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${images ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"' : ''}>\n`
    + entries.map(e => `<url>\n<loc>${e.url}</loc>\n`
      + (e.images ?? []).map(i => `<image:image>\n<image:loc>${i}</image:loc>\n</image:image>\n`).join('')
      + (e.lastModified ? `<lastmod>${iso(e.lastModified)}</lastmod>\n` : '')
      + (e.changeFrequency ? `<changefreq>${e.changeFrequency}</changefreq>\n` : '')
      + (typeof e.priority === 'number' ? `<priority>${e.priority}</priority>\n` : '')
      + '</url>\n').join('')
    + '</urlset>\n'
}

/** When this sitemap was made, or null if it does not say. */
export function sitemapBuiltAt(xml: string): Date | null {
  const m = /<!-- built (\S+) -->/.exec(xml.slice(0, 500)), d = m ? new Date(m[1]) : null
  return d && !isNaN(d.getTime()) ? d : null
}
