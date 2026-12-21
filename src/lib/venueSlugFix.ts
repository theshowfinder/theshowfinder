import type { createPublicClient } from './supabase/public'

// Old venue links with the wrong town on the end (Search Console "Not found", Dec 2026: barrowland-ballroom-bath,
// hampden-park-edinburgh, stageleeds-edinburgh). Venue slugs are "<name>-<town>", and a past import bug put some
// venues under the wrong town. When the same venue exists under its real town, that page is an exact replacement and
// the old link redirects there. Anything ambiguous stays a plain 404 (ChatGPT review, 21 Dec 2026: redirect only to
// an equivalent page): two or more possible venues, or a venue of that name really in the old link's town.

export function slugPart(s: string | null | undefined): string {
  return (s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

export interface VenueCandidate { slug: string; city: string | null; duplicate_of?: string | null }

/** Pure: given the old slug, a stem (old slug minus its town) and the venues whose slug starts with that stem, pick the replacement. */
export function pickVenueReplacement(oldSlug: string, stem: string, candidates: VenueCandidate[]): string | null {
  const oldTown = oldSlug.slice(stem.length + 1)
  // A merged duplicate still counts: its own page forwards to the venue that was kept (stageleeds-leeds, 21 Dec).
  const live = candidates.filter(c => c.slug !== oldSlug)
  // A venue starting with this name really is in the old link's town: we cannot tell which one was meant.
  if (live.some(c => slugPart(c.city) === oldTown)) return null
  const exact = live.filter(c => c.slug === `${stem}-${slugPart(c.city)}`)
  if (exact.length === 1) return exact[0].slug
  const kept = exact.filter(c => !c.duplicate_of)
  return kept.length === 1 ? kept[0].slug : null
}

type Db = ReturnType<typeof createPublicClient>

/** Try the old slug minus its last one, two or three words (towns like "newcastle-upon-tyne"). */
export async function findVenueBySlugStem(db: Db, oldSlug: string): Promise<string | null> {
  const parts = oldSlug.split('-')
  for (let drop = 1; drop <= 3 && parts.length - drop >= 1; drop++) {
    const stem = parts.slice(0, parts.length - drop).join('-')
    if (stem.length < 4) break
    try {
      const { data, error } = await db.from('venues').select('slug, city, duplicate_of:details->>duplicate_of')
        .like('slug', `${stem.replace(/[%_\\]/g, '\\$&')}-%`).limit(50) as unknown as { data: VenueCandidate[] | null; error: unknown }
      if (error || !data?.length) continue
      const pick = pickVenueReplacement(oldSlug, stem, data)
      if (pick) return pick
    } catch {
      return null
    }
  }
  return null
}
