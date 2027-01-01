# The sitemap is rebuilt daily without a release

Branch `fix/sitemap-daily-refresh`, from live `566cd0e`. No indexing rule, address, data or Stage 3 code is changed.

**Cause.** Next.js 16.2 gives Vercel any prerendered `/sitemap.xml` as a fixed file (`next/dist/build/adapter/build-complete.js`, `isStaticMetadataFile`). The daily rebuild and the refresh asked for by three jobs were ignored. `next start` rebuilds it, so the tests here could not see it.

**Change.**
- The same sitemap code (`src/lib/sitemapEntries.ts`, moved) is served by an ordinary route, `/feeds/all-pages.xml`, and shown at `/sitemap.xml` by a rewrite. The XML is word for word what Next.js wrote, plus a line saying when it was built.
- Rebuilt every 24 hours, and after facts-check, merge-duplicates and refresh-listings.
- A failed database read throws, so the last good sitemap stays and the rebuild is tried again.
- seo-files-check (every 3 hours) fails and emails when the list is over 30 hours old or does not say when it was built.

**Tests that block a release.** The build records what it hands to the host: nothing with a rebuild time may be a fixed file. A failed rebuild keeps the old list and build time; the next good one replaces both. The monitor fails on the sitemap of 31 December.

**Proof on Vercel.** Branch `test/sitemap-vercel-proof`, never to be merged: the same code with a 5-minute rebuild and, every other 10 minutes, a pretend failed read. Passed when the build time moves on by itself, stays put while reads fail, and moves on again.
