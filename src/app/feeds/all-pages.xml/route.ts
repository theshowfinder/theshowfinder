// The sitemap, served at /sitemap.xml (see src/lib/sitemapXml.ts for why it does not live there).
import sitemap from '@/lib/sitemapEntries'
import { sitemapXml } from '@/lib/sitemapXml'

// Rebuilt once a day, and after the jobs that change listings (refreshSitemap). If a database read fails, sitemap()
// throws: the last good copy stays up and the rebuild is tried again. At build time it stops the release.
export const revalidate = 300   // PROOF BRANCH, NEVER MERGE: 5 minutes instead of a day
export const maxDuration = 60

export async function GET() {
  // PROOF BRANCH, NEVER MERGE: every other 10 minutes the rebuild fails, as it does when a database read fails.
  if (process.env.NEXT_PHASE !== 'phase-production-build' && Math.floor(Date.now() / 600_000) % 2 === 1) throw new Error('[sitemap proof] pretend failed read')
  return new Response(sitemapXml(await sitemap(), new Date()), { headers: { 'content-type': 'application/xml', 'cache-control': 'public, max-age=0, must-revalidate' } })
}
