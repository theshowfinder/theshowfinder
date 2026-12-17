// Which artist records are the same act (Chris / audit 15 Dec 2026). Same name once letter case, a leading "The",
// "&" vs "and", apostrophes and punctuation are ignored. Merged automatically only when at most one of them carries a
// Ticketmaster attraction id; two different Ticketmaster ids for one name can be two different people ("Paul Smith"
// the comedian and the singer), so those wait for a person in Admin -> Artists. Hyphens become spaces, so a tribute
// spelt differently ("Oas-Is") never folds into the real act ("Oasis"). Pure module.

export interface ArtistLike {
  id: string
  name: string
  ticketmaster_id: string | null
  image_url: string | null
  bio: string | null
  created_at: string | null
  not_same_as: string[] | null
  upcoming: number
}

export function artistKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, '')
    .replace(/\s*&\s*/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/^the\s+/, '')
}

/**
 * The record to keep: the one with the Ticketmaster id (the nightly Ticketmaster import finds acts by that id and
 * rewrites its name and slug, so it must stay on the record it is on), then most upcoming shows, a photo, a bio, the oldest.
 */
export function keepOrder(a: ArtistLike, b: ArtistLike): number {
  return (Number(!!b.ticketmaster_id) - Number(!!a.ticketmaster_id))
    || (b.upcoming - a.upcoming)
    || (Number(!!b.image_url) - Number(!!a.image_url))
    || (Number(!!b.bio) - Number(!!a.bio))
    || String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''))
}

export interface ArtistGroup { key: string; keep: ArtistLike; dups: ArtistLike[]; auto: boolean; reason: string }

export function artistGroups(rows: ArtistLike[]): ArtistGroup[] {
  const byKey = new Map<string, ArtistLike[]>()
  for (const r of rows) {
    const k = artistKey(r.name)
    if (k.length < 2) continue
    byKey.set(k, [...(byKey.get(k) ?? []), r])
  }
  const out: ArtistGroup[] = []
  for (const [key, list] of byKey) {
    if (list.length < 2) continue
    const sorted = [...list].sort(keepOrder)
    const keep = sorted[0]
    // A person said "different act": those stay apart.
    const dups = sorted.slice(1).filter(d => !(keep.not_same_as ?? []).includes(d.id) && !(d.not_same_as ?? []).includes(keep.id))
    if (!dups.length) continue
    const tmIds = new Set([keep, ...dups].map(r => r.ticketmaster_id).filter(Boolean))
    out.push({ key, keep, dups, auto: tmIds.size <= 1, reason: tmIds.size <= 1 ? 'same name' : `${tmIds.size} different Ticketmaster acts with this name` })
  }
  return out.sort((a, b) => (b.keep.upcoming + b.dups.reduce((t, d) => t + d.upcoming, 0)) - (a.keep.upcoming + a.dups.reduce((t, d) => t + d.upcoming, 0)))
}
