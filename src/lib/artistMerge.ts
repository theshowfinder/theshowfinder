// Merges artist records that are one act (rules: src/lib/artistDedupe.ts). Nothing is deleted: the duplicate's shows,
// tours and followers move to the kept record, gaps (photo, bio, links) are filled from the duplicate, its name is
// added to the kept record's aliases, and it gets merged_into (its page redirects). Importers can re-link a show to a
// merged record by name; the nightly run moves those again.
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllPages } from '@/lib/pagedFetch'
import { artistGroups, type ArtistLike } from '@/lib/artistDedupe'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = any

const FILL = ['image_url', 'bio', 'bio_source', 'description', 'genre', 'website', 'spotify_id', 'wikipedia_url', 'musicbrainz_id', 'social_links',
  'tickets_url', 'gigsberg_url', 'viagogo_url', 'stubhub_url', 'vivid_seats_url', 'see_tickets_url', 'eventim_url', 'axs_url', 'gigantic_url', 'ticketmaster_id'] as const

export async function loadArtists(db: Db = createAdminClient()): Promise<ArtistLike[]> {
  const nowIso = new Date().toISOString()
  const [artists, links] = await Promise.all([
    fetchAllPages<any>((from, to) => db.from('artists').select('id, name, ticketmaster_id, image_url, bio, created_at, not_same_as').is('merged_into', null).order('id').range(from, to)),
    fetchAllPages<any>((from, to) => db.from('event_artists').select('artist_id, events!inner(start_date, merged_into)').gte('events.start_date', nowIso).is('events.merged_into', null).order('event_id').range(from, to)),
  ])
  const upcoming = new Map<string, number>()
  for (const l of links) upcoming.set(l.artist_id, (upcoming.get(l.artist_id) ?? 0) + 1)
  return artists.map((a: any) => ({ ...a, upcoming: upcoming.get(a.id) ?? 0 }))
}

export async function mergeArtistInto(keepId: string, dupId: string, db: Db = createAdminClient()): Promise<{ showsMoved: number; followsMoved: number }> {
  if (keepId === dupId) throw new Error('Same artist')
  const { data: rows } = await db.from('artists').select('*').in('id', [keepId, dupId])
  const keep = (rows ?? []).find((r: any) => r.id === keepId), dup = (rows ?? []).find((r: any) => r.id === dupId)
  if (!keep || !dup) throw new Error('Artist not found')
  if (keep.merged_into) throw new Error('The artist to keep has itself been merged into another')

  // Shows: move the links; where the show already lists the kept act, drop the duplicate link.
  const [{ data: dupLinks }, { data: keepLinks }] = await Promise.all([
    db.from('event_artists').select('event_id').eq('artist_id', dupId).limit(10000),
    db.from('event_artists').select('event_id').eq('artist_id', keepId).limit(10000),
  ])
  const have = new Set(((keepLinks ?? []) as any[]).map(r => r.event_id))
  const move = ((dupLinks ?? []) as any[]).map(r => r.event_id).filter(id => !have.has(id))
  const drop = ((dupLinks ?? []) as any[]).map(r => r.event_id).filter(id => have.has(id))
  for (let i = 0; i < move.length; i += 200) {
    const { error } = await db.from('event_artists').update({ artist_id: keepId }).eq('artist_id', dupId).in('event_id', move.slice(i, i + 200))
    if (error) throw new Error(`move shows: ${error.message}`)
  }
  for (let i = 0; i < drop.length; i += 200) await db.from('event_artists').delete().eq('artist_id', dupId).in('event_id', drop.slice(i, i + 200))

  await db.from('tours').update({ artist_id: keepId }).eq('artist_id', dupId)
  await db.from('news_candidates').update({ artist_id: keepId }).eq('artist_id', dupId)

  // Followers: move them; someone who already follows the kept record keeps that one follow.
  const [{ data: dupF }, { data: keepF }] = await Promise.all([
    db.from('follows').select('id, email').eq('kind', 'artist').eq('target_id', dupId),
    db.from('follows').select('email').eq('kind', 'artist').eq('target_id', keepId),
  ])
  const following = new Set(((keepF ?? []) as any[]).map(f => f.email.toLowerCase()))
  let followsMoved = 0
  for (const f of (dupF ?? []) as any[]) {
    if (following.has(f.email.toLowerCase())) { await db.from('follows').delete().eq('id', f.id); continue }
    await db.from('follows').update({ target_id: keepId }).eq('id', f.id)
    followsMoved++
  }

  const patch: Record<string, unknown> = { aliases: [...new Set([...(keep.aliases ?? []), dup.name, ...(dup.aliases ?? [])].filter((n: string) => n && n !== keep.name))] }
  for (const f of FILL) if (!keep[f] && dup[f]) patch[f] = dup[f]
  // The Ticketmaster id stays on one record only: move it if the kept one has none.
  const tmMoved = !keep.ticketmaster_id && !!dup.ticketmaster_id
  if (tmMoved) await db.from('artists').update({ ticketmaster_id: null }).eq('id', dupId)
  const { error: kErr } = await db.from('artists').update(patch).eq('id', keepId)
  if (kErr) throw new Error(`update kept artist: ${kErr.message}`)
  await db.from('artists').update({ merged_into: keepId, is_featured: false, featured_onsale: false }).eq('id', dupId)
  // Anything already merged into the duplicate now points at the kept record.
  await db.from('artists').update({ merged_into: keepId }).eq('merged_into', dupId)
  return { showsMoved: move.length, followsMoved }
}

/** A person said these are different acts: never suggest them again. */
export async function markNotSameArtist(aId: string, bId: string, db: Db = createAdminClient()) {
  const { data: rows } = await db.from('artists').select('id, not_same_as').in('id', [aId, bId])
  for (const r of (rows ?? []) as any[]) {
    const other = r.id === aId ? bId : aId
    await db.from('artists').update({ not_same_as: [...new Set([...(r.not_same_as ?? []), other])] }).eq('id', r.id)
  }
}

export interface ArtistDedupeResult { dryRun: boolean; artists: number; merged: number; showsMoved: number; followsMoved: number; relinked: number; toReview: number; examples: string[] }

/** Nightly: merge every confident group, move shows importers re-linked to merged records; the rest wait in Admin -> Artists. */
export async function runArtistDedupe(opts: { dryRun?: boolean; limit?: number } = {}): Promise<ArtistDedupeResult> {
  const db = createAdminClient()
  const res: ArtistDedupeResult = { dryRun: !!opts.dryRun, artists: 0, merged: 0, showsMoved: 0, followsMoved: 0, relinked: 0, toReview: 0, examples: [] }

  // Shows an importer linked to an already-merged record since last night.
  const { data: merged } = await db.from('artists').select('id, merged_into').not('merged_into', 'is', null).limit(20000)
  const mergedIds = ((merged ?? []) as any[]).map(m => m.id)
  for (let i = 0; i < mergedIds.length; i += 200) {
    const { data: stray } = await db.from('event_artists').select('artist_id').in('artist_id', mergedIds.slice(i, i + 200)).limit(1000)
    for (const id of [...new Set(((stray ?? []) as any[]).map(s => s.artist_id))]) {
      const target = ((merged ?? []) as any[]).find(m => m.id === id)?.merged_into
      if (!target) continue
      res.relinked++
      if (!opts.dryRun) await mergeArtistInto(target, id, db)
    }
  }

  const artists = await loadArtists(db)
  res.artists = artists.length
  for (const g of artistGroups(artists)) {
    if (!g.auto) { res.toReview++; continue }
    for (const d of g.dups) {
      if (opts.limit !== undefined && res.merged >= opts.limit) return res
      res.merged++
      if (res.examples.length < 40) res.examples.push(`${d.name} [${d.upcoming}] -> ${g.keep.name} [${g.keep.upcoming}]`)
      if (!opts.dryRun) { const r = await mergeArtistInto(g.keep.id, d.id, db); res.showsMoved += r.showsMoved; res.followsMoved += r.followsMoved }
    }
  }
  return res
}
