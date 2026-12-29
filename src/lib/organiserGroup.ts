// Server-side loaders for an organiser's public presence: their page (/promoters/[slug]), "More from {name}" on
// every event they list, the sitemap and the website widget. Organiser rows are read with the service client and
// only these public columns leave this file: the organisers table is not public under RLS (emails, Stripe ids).
// Rule (Chris, 3 Dec 2026): any organiser who lists events gets a page and their other events linked from each one.
// A failed lookup throws (criticalRead): it never means "no such organiser" or "nothing coming up".
import { cache } from 'react'
import { criticalAdminRead, criticalRead } from '@/lib/criticalRead'
import { fetchAllPages } from '@/lib/pagedFetch'
import { LIVE_EVENT_STATUSES } from '@/lib/eventPools'
import { dropDuplicateEvents } from '@/lib/listedEvents'
import { throwIfDbFailure } from '@/lib/dbResult'
import { groupOrganisers, organiserDomain, pickPrimary, tidyOrganiserName, type OrganiserLite } from '@/lib/organiserGroupCore'

export type PublicOrganiser = OrganiserLite & { bio: string | null; logo_url: string | null; instagram: string | null; facebook: string | null }
export interface OrganiserGroup {
  primary: PublicOrganiser          // the account that speaks for the group (name, bio, links, canonical slug)
  name: string                      // tidied display name
  ids: string[]                     // every account in the group
  slugs: string[]
  upcoming: number                  // upcoming live events across the group
}
export type OrganiserEvent = { id: string; slug: string; title: string; start_date: string; image_url: string | null; venue: { name: string | null; city: string | null } | null }

const COLS = 'id, name, slug, website, bio, logo_url, instagram, facebook'

async function upcomingCounts(ids: string[]): Promise<Record<string, number>> {
  const { data } = await criticalRead('organiser event counts', db => db.from('events').select('organiser_id')
    .in('organiser_id', ids).gte('start_date', new Date().toISOString()).in('status', LIVE_EVENT_STATUSES).limit(1000)) as unknown as { data: { organiser_id: string }[] | null }
  const out: Record<string, number> = {}
  for (const r of data ?? []) out[r.organiser_id] = (out[r.organiser_id] ?? 0) + 1
  return out
}

export const loadOrganiserGroup = cache(async (by: { slug?: string; id?: string }): Promise<OrganiserGroup | null> => {
  if (!by.slug && !by.id) return null
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return null   // a preview without the key has no organiser pages, as before
  return criticalAdminRead(`organiser ${by.slug ?? by.id}`, async admin => {
    const q = admin.from('organisers').select(COLS)
    const { data: seed, error } = await (by.id ? q.eq('id', by.id) : q.eq('slug', by.slug!)).maybeSingle() as { data: PublicOrganiser | null; error: Parameters<typeof throwIfDbFailure>[0] }
    throwIfDbFailure(error, 'organiser')
    if (!seed) return null
    let group: PublicOrganiser[] = [seed]
    const domain = organiserDomain(seed.website)
    if (domain) {
      const { data: cands } = await admin.from('organisers').select(COLS).ilike('website', `%${domain}%`).limit(50) as { data: PublicOrganiser[] | null }
      group = groupOrganisers(seed, cands ?? []) as PublicOrganiser[]
    }
    const ids = group.map(o => o.id)
    const counts = await upcomingCounts(ids)
    const primary = pickPrimary(group, counts) as PublicOrganiser
    // Name, bio and links: the primary's, falling back to any account that filled them in.
    const firstOf = <K extends keyof PublicOrganiser>(k: K) => primary[k] ?? group.find(o => o[k])?.[k] ?? null
    return {
      primary: { ...primary, bio: firstOf('bio') as string | null, logo_url: firstOf('logo_url') as string | null, instagram: firstOf('instagram') as string | null, facebook: firstOf('facebook') as string | null },
      name: tidyOrganiserName(primary.name) || 'Organiser',
      ids,
      slugs: group.map(o => o.slug),
      upcoming: Object.values(counts).reduce((a, b) => a + b, 0),
    }
  })
})

/** Upcoming live events across the group, soonest first, duplicates merged. */
export function loadOrganiserEvents(group: Pick<OrganiserGroup, 'ids'>, opts: { excludeId?: string; limit?: number } = {}): Promise<OrganiserEvent[]> {
  return criticalRead('organiser events', async supabase => {
    let q = supabase.from('events')
      .select('id, slug, title, start_date, image_url, venue:venues(name, city)')
      .in('organiser_id', group.ids).gte('start_date', new Date().toISOString()).in('status', LIVE_EVENT_STATUSES)
    if (opts.excludeId) q = q.neq('id', opts.excludeId)
    const { data } = await q.order('start_date', { ascending: true }).limit(opts.limit ?? 100)
    return dropDuplicateEvents(supabase, (data ?? []) as unknown as OrganiserEvent[])
  })
}

/** One slug per organiser group with upcoming events: for the sitemap (no duplicate pages for joined accounts). */
export async function organiserSlugsWithEvents(): Promise<string[]> {
  const now = new Date().toISOString()
  const rows = await criticalRead('sitemap organisers', db => fetchAllPages<{ organiser_id: string }>((from, to) => db.from('events').select('organiser_id')
    .not('organiser_id', 'is', null).gte('start_date', now).in('status', LIVE_EVENT_STATUSES).order('id').range(from, to) as unknown as PromiseLike<{ data: { organiser_id: string }[] | null; error: { message: string } | null }>))
  const seen = new Set<string>()
  const slugs: string[] = []
  for (const id of new Set(rows.map(r => r.organiser_id))) {
    if (seen.has(id)) continue
    const g = await loadOrganiserGroup({ id })
    if (!g) continue
    g.ids.forEach(i => seen.add(i))
    slugs.push(g.primary.slug)
  }
  return slugs
}
