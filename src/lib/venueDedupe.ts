// One building, one venue record (Chris, 13 Dec 2026: "our code knows that one venue with slightly differently
// organised names is the same venue, and merges them, with a list of the variants for each venue").
// Pure (no '@/' imports) so it runs under node --test.
//
//   same  -> merged automatically: the names are identical once the town, "The", punctuation, "&"/"and", a trailing
//            address and a bracketed other name are ignored ("M&S Bank Arena (Liverpool Echo Arena)" = "M&S Bank
//            Arena Liverpool"; "Hare & Hounds" = "Hare and Hounds"; "OVO Hydro (formerly The SSE Hydro)" = "OVO Hydro").
//   maybe -> listed in Admin -> Venues for a person: one name inside the other, or half the words shared, AND the
//            same postcode or within 150 m ("Sheffield City Hall" vs "Sheffield City Hall Ballroom" is a room).
// Rooms stay separate venues: a bracket naming a room ("(Victoria Room)") is not treated as another name.
import { venueRecordKey, venueNameVariants } from './venueAlias.ts'
export { venueNameVariants }

/** Comparable keys for a record: its name variants plus any aliases already saved on it. */
export function venueKeys(name: string | null | undefined, city: string | null | undefined, aliases: readonly string[] = []): Set<string> {
  const keys = new Set<string>()
  for (const n of [name ?? '', ...aliases]) for (const v of venueNameVariants(n)) { const k = venueRecordKey(v, city); if (k) keys.add(k) }
  return keys
}

export interface VenueLike {
  id: string
  name: string | null
  city: string | null
  postcode?: string | null
  lat?: number | null
  lng?: number | null
  aliases?: string[]
}

const pc = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, '').toUpperCase()
const cityKey = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/[^a-z]/g, '')

/** Metres between two points (equirectangular is plenty at this scale); null when either is unknown. */
export function metresApart(a: Pick<VenueLike, 'lat' | 'lng'>, b: Pick<VenueLike, 'lat' | 'lng'>): number | null {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null
  const x = (b.lng - a.lng) * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180)
  const y = b.lat - a.lat
  return Math.sqrt(x * x + y * y) * 111_320
}

export function sameVenueVerdict(a: VenueLike, b: VenueLike): 'same' | 'maybe' | null {
  if (a.id === b.id || cityKey(a.city) !== cityKey(b.city) || !cityKey(a.city)) return null
  const pa = pc(a.postcode), pb = pc(b.postcode)
  // Both postcodes known and different districts: two places, whatever the names say.
  if (pa.length >= 5 && pb.length >= 5 && pa.slice(0, -3) !== pb.slice(0, -3)) return null
  const ka = venueKeys(a.name, a.city, a.aliases), kb = venueKeys(b.name, b.city, b.aliases)
  for (const k of ka) if (kb.has(k)) return 'same'
  const dist = metresApart(a, b)
  const near = (pa.length >= 5 && pa === pb) || (dist !== null && dist < 150)
  if (!near) return null
  for (const x of ka) for (const y of kb) {
    const tx = new Set(x.split(' ')), ty = new Set(y.split(' '))
    const [s, l] = tx.size <= ty.size ? [tx, ty] : [ty, tx]
    const shared = [...s].filter(t => l.has(t)).length
    if (shared >= 1 && shared / s.size >= 0.5) return 'maybe'
  }
  return null
}

/** Which of two records to keep: the Ticketmaster one, then the busier one, then the older one. */
export function keepFirst<T extends { id: string; ticketmaster_id?: string | null; upcoming?: number; created_at?: string | null }>(a: T, b: T): [T, T] {
  const score = (v: T) => (v.ticketmaster_id ? 1_000_000 : 0) + (v.upcoming ?? 0)
  if (score(a) !== score(b)) return score(a) > score(b) ? [a, b] : [b, a]
  return (a.created_at ?? '') <= (b.created_at ?? '') ? [a, b] : [b, a]
}

/** Every pair in a list of venues worth a verdict, grouped by city so this stays fast for 6,000+ records. */
export function venuePairs<T extends VenueLike>(venues: T[]): Array<{ a: T; b: T; verdict: 'same' | 'maybe' }> {
  const byCity = new Map<string, T[]>()
  for (const v of venues) { const k = cityKey(v.city); if (k) byCity.set(k, [...(byCity.get(k) ?? []), v]) }
  const out: Array<{ a: T; b: T; verdict: 'same' | 'maybe' }> = []
  for (const list of byCity.values()) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const verdict = sameVenueVerdict(list[i], list[j])
      if (verdict) out.push({ a: list[i], b: list[j], verdict })
    }
  }
  return out
}
