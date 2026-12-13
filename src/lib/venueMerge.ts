// Merges two venue records that are one building (rules: src/lib/venueDedupe.ts). The duplicate keeps existing
// (nothing is deleted): its events move to the kept record, it gets details.duplicate_of = kept id (every importer
// follows that through canonicalVenueId, src/lib/venueAlias.ts), its page redirects, and its name is added to the
// kept record's details.aliases, the list of names that venue is known by.
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllPages } from '@/lib/pagedFetch'
import { venuePairs, keepFirst, type VenueLike } from '@/lib/venueDedupe'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = any

export type VenueRow = VenueLike & { slug: string | null; ticketmaster_id: string | null; created_at: string | null; capacity: number | null; details: Record<string, any> | null; upcoming: number }

const aliasesOf = (d: Record<string, any> | null | undefined): string[] => Array.isArray(d?.aliases) ? d!.aliases.filter((x: unknown) => typeof x === 'string') : []
const notSame = (d: Record<string, any> | null | undefined): string[] => Array.isArray(d?.not_same_as) ? d!.not_same_as : []

export async function loadVenues(db: Db = createAdminClient()): Promise<VenueRow[]> {
  const nowIso = new Date().toISOString()
  const [venues, events] = await Promise.all([
    fetchAllPages<any>((from, to) => db.from('venues').select('id, name, slug, city, postcode, lat, lng, ticketmaster_id, created_at, capacity, details').order('id').range(from, to)),
    fetchAllPages<any>((from, to) => db.from('events').select('venue_id').gte('start_date', nowIso).is('merged_into', null).order('id').range(from, to)),
  ])
  const upcoming = new Map<string, number>()
  for (const e of events) if (e.venue_id) upcoming.set(e.venue_id, (upcoming.get(e.venue_id) ?? 0) + 1)
  return venues
    .filter((v: any) => typeof v.details?.duplicate_of !== 'string')
    .map((v: any) => ({ ...v, aliases: aliasesOf(v.details), upcoming: upcoming.get(v.id) ?? 0 }))
}

/** Pairs to merge or to show a person, minus pairs a person already said are two places. */
export function findVenuePairs(venues: VenueRow[]) {
  return venuePairs(venues).filter(p => !notSame(p.a.details).includes(p.b.id) && !notSame(p.b.details).includes(p.a.id))
}

export async function mergeVenueInto(keepId: string, dupId: string, db: Db = createAdminClient()): Promise<{ eventsMoved: number }> {
  if (keepId === dupId) throw new Error('Same venue')
  const { data: rows } = await db.from('venues').select('id, name, postcode, lat, lng, capacity, website, address, details').in('id', [keepId, dupId])
  const keep = (rows ?? []).find((r: any) => r.id === keepId), dup = (rows ?? []).find((r: any) => r.id === dupId)
  if (!keep || !dup) throw new Error('Venue not found')
  if (typeof keep.details?.duplicate_of === 'string') throw new Error('The venue to keep has itself been merged into another')

  const { data: moved, error } = await db.from('events').update({ venue_id: keepId }).eq('venue_id', dupId).select('id')
  if (error) throw new Error(`move events: ${error.message}`)
  // Backlink prospects: one per venue (unique). Move it only if the kept venue has none.
  const { data: kp } = await db.from('link_prospects').select('id').eq('venue_id', keepId).maybeSingle()
  if (!kp) await db.from('link_prospects').update({ venue_id: keepId }).eq('venue_id', dupId)

  // The kept record learns the other names and fills any gaps from the duplicate.
  const aliases = [...new Set([...aliasesOf(keep.details), dup.name, ...aliasesOf(dup.details)].filter((n: string) => n && n !== keep.name))]
  const patch: Record<string, unknown> = { details: { ...(keep.details ?? {}), aliases } }
  for (const f of ['postcode', 'lat', 'lng', 'capacity', 'website', 'address'] as const) if (!keep[f] && dup[f]) patch[f] = dup[f]
  await db.from('venues').update(patch).eq('id', keepId)
  await db.from('venues').update({ details: { ...(dup.details ?? {}), duplicate_of: keepId, merged_at: new Date().toISOString() } }).eq('id', dupId)
  return { eventsMoved: (moved ?? []).length }
}

/** A person said these two are different places: never suggest them again. */
export async function markNotSameVenue(aId: string, bId: string, db: Db = createAdminClient()) {
  const { data: rows } = await db.from('venues').select('id, details').in('id', [aId, bId])
  for (const r of (rows ?? []) as any[]) {
    const other = r.id === aId ? bId : aId
    await db.from('venues').update({ details: { ...(r.details ?? {}), not_same_as: [...new Set([...notSame(r.details), other])] } }).eq('id', r.id)
  }
}

/** Saves another name for a venue (so importers find this record when a feed spells it that way). */
export async function addVenueAlias(venueId: string, alias: string, db: Db = createAdminClient()) {
  const name = alias.trim().slice(0, 120)
  if (!name) return
  const { data: v } = await db.from('venues').select('name, details').eq('id', venueId).maybeSingle()
  if (!v) throw new Error('Venue not found')
  const aliases = [...new Set([...aliasesOf(v.details), name])].filter(n => n !== v.name)
  await db.from('venues').update({ details: { ...(v.details ?? {}), aliases } }).eq('id', venueId)
}

export interface VenueDedupeResult { dryRun: boolean; venues: number; merged: number; eventsMoved: number; toReview: number; examples: string[] }

/** Nightly: merge every confident pair; the rest wait in Admin -> Venues. */
export async function runVenueDedupe(opts: { dryRun?: boolean; limit?: number } = {}): Promise<VenueDedupeResult> {
  const db = createAdminClient()
  const venues = await loadVenues(db)
  const pairs = findVenuePairs(venues)
  const res: VenueDedupeResult = { dryRun: !!opts.dryRun, venues: venues.length, merged: 0, eventsMoved: 0, toReview: 0, examples: [] }
  const gone = new Set<string>()
  for (const p of pairs) {
    if (p.verdict !== 'same') { res.toReview++; continue }
    if (gone.has(p.a.id) || gone.has(p.b.id)) continue
    if (opts.limit !== undefined && res.merged >= opts.limit) break
    const [keep, dup] = keepFirst(p.a, p.b)
    gone.add(dup.id)
    res.merged++
    if (res.examples.length < 40) res.examples.push(`${dup.name} -> ${keep.name} (${keep.city})`)
    if (!opts.dryRun) res.eventsMoved += (await mergeVenueInto(keep.id, dup.id, db)).eventsMoved
  }
  return res
}
