import type { createAdminClient } from '@/lib/supabase/admin'

// For reminder emails: each show's headline act, and how many of that act's other dates go on sale at the same time
// (Chris, 2 Dec 2026: someone reminded about one Wankernomics date should hear the other 25 are on sale too).
type Db = ReturnType<typeof createAdminClient>
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Enriched { artistId: string; artistName: string; artistSlug: string; otherDates: number }

export async function enrichWithTour(db: Db, events: Array<{ id: string; onsale_date: string | null }>): Promise<Map<string, Enriched>> {
  const out = new Map<string, Enriched>()
  if (!events.length) return out
  const l = db as Loose
  const { data: heads } = await l.from('event_artists').select('event_id, artist_id, is_headliner, artists(name, slug)').in('event_id', events.map(e => e.id)).eq('is_headliner', true)
  const headOf = new Map<string, { artist_id: string; artists: { name: string; slug: string } | null }>()
  for (const h of (heads ?? []) as Loose[]) if (!headOf.has(h.event_id)) headOf.set(h.event_id, h)
  const artistIds = [...new Set([...headOf.values()].map(h => h.artist_id))]
  if (!artistIds.length) return out
  const { data: theirs } = await l.from('event_artists').select('artist_id, events!inner(id, onsale_date, status)').in('artist_id', artistIds).in('events.status', ['upcoming', 'on_sale']).limit(5000)
  for (const e of events) {
    const h = headOf.get(e.id)
    if (!h?.artists) continue
    const at = e.onsale_date ? Date.parse(e.onsale_date) : NaN
    const others = ((theirs ?? []) as Loose[]).filter(r => r.artist_id === h.artist_id && r.events.id !== e.id && !Number.isNaN(at) && r.events.onsale_date && Math.abs(Date.parse(r.events.onsale_date) - at) <= 3_600_000)
    out.set(e.id, { artistId: h.artist_id, artistName: h.artists.name, artistSlug: h.artists.slug, otherDates: new Set(others.map(r => r.events.id)).size })
  }
  return out
}
