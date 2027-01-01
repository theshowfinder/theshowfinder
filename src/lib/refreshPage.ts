import { revalidateTag } from 'next/cache'
import { SITEMAP_ROUTE } from './sitemapXml'

/**
 * For scheduled jobs: ask for a cached page to be rebuilt, but keep the old copy until the new one is ready.
 *
 * revalidatePath() throws the old copy away at once, so if the database then fails, every visitor (and Google) gets a
 * 500 until it is back (29 Dec 2026). This marks the same page as out of date instead: the next visit still gets the
 * old copy while the new one is built behind it, and a failed build leaves the old copy up and is tried again.
 * The price is that one more visitor may see the old copy. Where that matters (admin edits, tickets selling out), use
 * revalidatePath.
 *
 * Same arguments as revalidatePath. `type` is for route patterns ('/cities/[city]', 'page'); for one address leave it
 * out ('/venues/fixture-hall'), as address + 'layout' matches nothing.
 */
export function refreshPage(path: string, type?: 'page' | 'layout'): void {
  // The tag Next.js puts on every cached page: node_modules/next/dist/docs/01-app/02-guides/how-revalidation-works.md
  revalidateTag(`_N_T_${path}${type ? `${path === '/' ? '' : '/'}${type}` : ''}`, 'max')
}

/** The sitemap. Its public address is only a rewrite, so refreshPage('/sitemap.xml') would do nothing. */
export const refreshSitemap = () => refreshPage(SITEMAP_ROUTE)
