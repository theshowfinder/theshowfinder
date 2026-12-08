// One venue, one record. When two venue records turn out to be the same building (8 Dec 2026: 47 pairs such as
// "Komedia" / "Brighton Komedia", "AO Arena" / "Manchester Arena", "First Direct Arena" / "Leeds First Direct Bank
// Arena"), their events are moved to the record that is kept and the other record gets
// venues.details.duplicate_of = <kept venue id>. Nothing is deleted.
//
// Importers find a venue by Ticketmaster id, slug or name, so the next sync would land on the old record again and
// re-create the duplicate. Every importer passes the id it found through canonicalVenueId(), which follows
// duplicate_of to the kept record. findSameVenueInCity() lets an importer reuse an existing record whose name only
// differs by the town, "The" or punctuation instead of creating a new one.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = any

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const aliasCache = new Map<string, string>()

/** The id of the record that is kept for this venue (the same id when it is not a known duplicate). */
export async function canonicalVenueId(db: Db, id: string | null | undefined): Promise<string | null> {
  if (!id) return null
  const cached = aliasCache.get(id)
  if (cached) return cached
  let current = id
  const seen = new Set<string>([id])
  for (let hop = 0; hop < 4; hop++) {
    const { data } = await db.from('venues').select('details').eq('id', current).maybeSingle()
    const next = (data?.details as Record<string, unknown> | null)?.duplicate_of
    if (typeof next !== 'string' || !UUID.test(next) || seen.has(next)) break
    seen.add(next)
    current = next
  }
  aliasCache.set(id, current)
  return current
}

const norm = (v: string | null | undefined) =>
  (v ?? '').toLowerCase().replace(/['’]/g, '').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * A venue record's name without the town, "The" and punctuation: "Manchester The Deaf Institute." and "The Deaf
 * Institute" both give "deaf institute"; "Chalk, Brighton" and "Chalk" give "chalk". Room words are kept, so
 * "Academy 2" and "Academy" stay two records (two rooms are two venues).
 */
export function venueRecordKey(name: string | null | undefined, city: string | null | undefined): string {
  let n = ` ${norm(name)} `
  for (const word of norm(city).split(' ')) if (word.length > 2) n = n.replace(new RegExp(`\\s${word}\\s`, 'g'), ' ')
  n = n.replace(/\bthe\b/g, ' ').replace(/\s+/g, ' ').trim()
  return n.length >= 3 ? n : ''
}

const compactPostcode = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, '').toUpperCase()

/** Pure matcher, exported for tests: the existing record a new venue name in this city is the same as, if any. */
export function pickSameVenue<T extends { id: string; name: string | null; postcode?: string | null }>(rows: T[], name: string, city: string, postcode?: string | null): T | null {
  const want = venueRecordKey(name, city)
  if (!want) return null
  const pc = compactPostcode(postcode)
  const hits = rows.filter(r => {
    if (venueRecordKey(r.name, city) !== want) return false
    const rpc = compactPostcode(r.postcode)
    return !(pc.length >= 5 && rpc.length >= 5 && pc !== rpc) // both postcodes known and different: two places
  })
  return hits[0] ?? null
}

/** An existing venue record in this city with the same name once town / "The" / punctuation are ignored. */
export async function findSameVenueInCity(db: Db, name: string, city: string, postcode?: string | null): Promise<string | null> {
  if (!venueRecordKey(name, city)) return null
  const { data } = await db.from('venues').select('id, name, postcode').ilike('city', city).limit(5000)
  const hit = pickSameVenue((data ?? []) as Array<{ id: string; name: string | null; postcode: string | null }>, name, city, postcode)
  return hit ? canonicalVenueId(db, hit.id) : null
}
