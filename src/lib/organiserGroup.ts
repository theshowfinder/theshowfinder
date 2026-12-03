// Server-side loaders for an organiser's public presence: their page (/promoters/[slug]), "More from {name}" on
// every event they list, the sitemap and the website widget. Organiser rows are read with the service client and
// only these public columns leave this file: the organisers table is not public under RLS (emails, Stripe ids).
// Rule (Chris, 3 Dec 2026): any organiser who lists events gets a page and their other events linked from each one.
import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'
import { createPublicClient } from '@/lib/supabase/public'
import { LIVE_EVENT_STATUSES } from '@/lib/eventPools'
import { dropDuplicateEvents } from '@/lib/listedEvents'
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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (createPublicClient() as any).from('events').select('organiser_id')
    .in('organiser_id', ids).gte('start_date', new Date().toISOString()).in('status', LIVE_EVENT_STATUSES).limit(1000)
  const out: Record<string, number> = {}
  for (const r of (data ?? []) as { organiser_id: string }[]) out[r.organiser_id] = (out[r.organiser_id] ?? 0) + 1
  return out
}

export const loadOrganiserGroup = cache(async (by: { slug?: string; id?: string }): Promise<OrganiserGroup | null> => {
  if (!by.slug && !by.id) return null
  try {
    const admin = createAdminClient()
    const q = admin.from('organisers').select(COLS)
    const { data: seed } = await (by.id ? q.eq('id', by.id) : q.eq('slug', by.slug!)).maybeSingle() as { data: PublicOrganiser | null }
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
  } catch (err) {
    console.error('[organiserGroup] load failed', err)
    return null
  }
})

/** Upcoming live events across the group, soonest first, duplicates merged. */
export async function loadOrganiserEvents(group: Pick<OrganiserGroup, 'ids'>, opts: { excludeId?: string; limit?: number } = {}): Promise<OrganiserEvent[]> {
  const supabase = createPublicClient()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let q = (supabase as any).from('events')
    .select('id, slug, title, start_date, image_url, venue:venues(name, city)')
    .in('organiser_id', group.ids).gte('start_date', new Date().toISOString()).in('status', LIVE_EVENT_STATUSES)
  if (opts.excludeId) q = q.neq('id', opts.excludeId)
  const { data } = await q.order('start_date', { ascending: true }).limit(opts.limit ?? 100)
  return dropDuplicateEvents(supabase, (data ?? []) as OrganiserEvent[])
}

/** One slug per organiser group with upcoming events: for the sitemap (no duplicate pages for joined accounts). */
export async function organiserSlugsWithEvents(): Promise<string[]> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (createPublicClient() as any).from('events').select('organiser_id')
      .not('organiser_id', 'is', null).gte('start_date', new Date().toISOString()).in('status', LIVE_EVENT_STATUSES).limit(5000)
    const ids = [...new Set(((data ?? []) as { organiser_id: string }[]).map(r => r.organiser_id))]
    if (!ids.length) return []
    const seen = new Set<string>()
    const slugs: string[] = []
    for (const id of ids) {
      if (seen.has(id)) continue
      const g = await loadOrganiserGroup({ id })
      if (!g) continue
      g.ids.forEach(i => seen.add(i))
      slugs.push(g.primary.slug)
    }
    return slugs
  } catch (err) {
    console.error('[organiserGroup] sitemap slugs failed', err)
    return []
  }
}
