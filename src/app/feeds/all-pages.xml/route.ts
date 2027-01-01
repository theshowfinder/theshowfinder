// The sitemap, served at /sitemap.xml (see src/lib/sitemapXml.ts for why it does not live there).
import sitemap from '@/lib/sitemapEntries'
import { sitemapXml } from '@/lib/sitemapXml'

// Rebuilt once a day, and after the jobs that change listings (refreshSitemap). If a database read fails, sitemap()
// throws: the last good copy stays up and the rebuild is tried again. At build time it stops the release.
export const revalidate = 86400
export const maxDuration = 60

export async function GET() {
  return new Response(sitemapXml(await sitemap(), new Date()), { headers: { 'content-type': 'application/xml', 'cache-control': 'public, max-age=0, must-revalidate' } })
}
