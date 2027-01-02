// Venue families: rooms of one building ("O2 Academy Birmingham" / "O2 Academy2 Birmingham" / "O2 Academy3
// Birmingham", "O2 Institute 1/2/3", "<Venue> Upstairs" / "Downstairs" / "The Studio") are one place.
// Ticketmaster and TicketWeb sometimes list the same gig twice, each under a different room of the same building
// (Airbag, 23 Oct 2026: Ticketmaster in O2 Academy2, TicketWeb in O2 Academy), and the canonical grouping
// (event_canonical_map) only ever grouped by venue id, so the show appeared twice.
// Pure module (relative imports only) so it runs under `node --test`.
// A building match alone is never a duplicate: two different acts in Academy 1 and Academy 2 on the same night are
// two shows. Whether two listings are one performance is performanceIdentity.ts.

export interface VenueLike {
  id?: string | null
  name: string | null
  city?: string | null
  postcode?: string | null
  lat?: number | null
  lng?: number | null
}

const norm = (v: string | null | undefined) =>
  (v ?? '').toLowerCase().replace(/['’]/g, '').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()

// Room / part-of-building words. Phrases first (so "main hall" goes before a lone word would).
const ROOM_PHRASES = [
  'second room', 'main room', 'main hall', 'main stage', 'small hall', 'great hall', 'tv studio', 'the studio', 'studio',
  'upstairs', 'downstairs', 'basement', 'ballroom', 'auditorium', 'bar', 'lounge', 'cellar', 'attic', 'courtyard', 'complex',
]
const NUMBER_WORD = '(?:\\d|one|two|three|four|i{1,3})'
// "Academy2", "Institute3", "Room 2", "Stage 2", "Hall 2" -> the building word only.
const NUMBERED_ROOM = new RegExp(`\\b(academy|institute|arena|room|stage|hall|studio|club|ritz)\\s*${NUMBER_WORD}\\b`, 'g')
const ROOM_PHRASE = new RegExp(`\\b(?:${ROOM_PHRASES.join('|')})\\b`, 'g')
const LONE_ROOM = /\b(room|stage)\b/g

/**
 * The building a venue name refers to, with room words and the town removed: "O2 Academy2 Birmingham" and
 * "O2 Academy Birmingham" both give "o2 academy". Empty when nothing distinctive is left.
 */
export function venueBuildingName(name: string | null | undefined, city?: string | null): string {
  let n = ` ${norm(name)} `
  // The town is not part of the building's name ("O2 Academy Birmingham").
  for (const word of norm(city).split(' ')) if (word.length > 2) n = n.replace(new RegExp(`\\s${word}\\s`, 'g'), ' ')
  n = n.replace(/\bformerly\b.*$/, ' ')
  n = n.replace(NUMBERED_ROOM, '$1')
  n = n.replace(ROOM_PHRASE, ' ').replace(LONE_ROOM, ' ')
  n = n.replace(/\b(the|at|of)\b/g, ' ').replace(/\s+/g, ' ').trim()
  return n.length >= 2 ? n : ''
}

const POSTCODE = /^([a-z]{1,2}\d[a-z\d]?)\s*(\d[a-z]{2})$/
export function normalPostcode(v: string | null | undefined): string {
  const m = POSTCODE.exec(norm(v).replace(/\s+/g, ''))
  return m ? `${m[1]} ${m[2]}` : ''
}

export function metresApart(a: VenueLike, b: VenueLike): number | null {
  const ok = (v: VenueLike) => typeof v.lat === 'number' && typeof v.lng === 'number' && !(v.lat === 0 && v.lng === 0)
  if (!ok(a) || !ok(b)) return null
  const rad = Math.PI / 180
  const dLat = (b.lat! - a.lat!) * rad, dLng = (b.lng! - a.lng!) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat! * rad) * Math.cos(b.lat! * rad) * Math.sin(dLng / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h))
}

export const SAME_BUILDING_METRES = 150

/** One building name inside the other ("Oran Mor" / "Oran Mor Auditorium", "Limelight" / "Limelight Complex"). */
function nameContains(a: string, b: string): boolean {
  if (!a || !b) return false
  if (a === b) return true   // "The O2" / "The O2" (only when the town, postcode or map also agree: see sameBuilding)
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (short.length < 6) return false
  return ` ${long} `.includes(` ${short} `)
}

/**
 * Why two venues are the same building, or null.
 *   'venue'    same venue id
 *   'name'     same building name once room words and the town are removed (or one name inside the other), and the
 *              same town, postcode or spot on the map: strong
 *   'postcode' / 'coords'  names unrelated, but the same postcode or within 150 m: weaker (neighbours share postcodes)
 * A shared town name alone is never a match ("O2 Academy" in Leeds and Birmingham are two buildings).
 */
// Council and tourism feeds often give only a town or area as the "venue" ("Southampton", "Central Bristol",
// "West Midlands"). That says which town, not which building.
const PLACE_WORDS = /\b(central|north|south|east|west|greater|city|centre|center|area|various|venues?|online|tbc|uk|midlands|somerset|yorkshire|devon|cornwall|kent|surrey|sussex|essex|hampshire|county)\b/g
/** The venue name is only a town or area, not a building. */
export function isPlaceOnly(v: VenueLike): boolean {
  const n = norm(v.name)
  if (!n) return true
  const rest = ` ${n} `.replace(` ${norm(v.city)} `, ' ').replace(PLACE_WORDS, ' ').replace(/\b(the|and|of)\b/g, ' ').trim()
  return rest === ''
}

/**
 * Why two venues are the same building, or null.
 *   'place' = one side names only a town or area and it is the other's town: the building is unknown, so only an
 *             exact act match on the same day counts as the same show (see isSameShow).
 */
export function sameBuilding(a: VenueLike, b: VenueLike): 'venue' | 'name' | 'postcode' | 'coords' | 'place' | null {
  if (a.id && b.id && a.id === b.id) return 'venue'
  const pa = normalPostcode(a.postcode), pb = normalPostcode(b.postcode)
  const samePostcode = Boolean(pa && pa === pb)
  const m = metresApart(a, b)
  const close = m !== null && m <= SAME_BUILDING_METRES
  const sameTown = Boolean(norm(a.city) && norm(a.city) === norm(b.city))
  // Strip both towns from both names: TM says "Royal Concert Hall Nottingham", a council feed "Royal Concert Hall".
  const towns = [a.city, b.city].filter(Boolean).join(' ')
  const na = venueBuildingName(a.name, towns), nb = venueBuildingName(b.name, towns)
  if ((sameTown || samePostcode || close) && nameContains(na, nb)) return 'name'
  if (samePostcode) return 'postcode'
  if (close) return 'coords'
  if ((isPlaceOnly(a) || isPlaceOnly(b)) && sameTown) return 'place'
  return null
}

// ── The act ────────────────────────────────────────────────────────────────

/** Title reduced to the act: no "The", no bracketed notes, no tour name after " - " / ":". */
export function actTitle(title: string | null | undefined): string {
  const raw = (title ?? '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
  const head = raw.split(/\s[-–—|:]\s|:\s/)[0] ?? raw
  // "&", "+" and "and" are the same joiner ("Massive Wagons + Terrorvision" / "Massive Wagons & Terrorvision").
  return norm(head).replace(/^the\s+/, '').replace(/\band\b/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Act name without a disambiguation note: "Airbag (Norway)" -> "airbag". */
export function actName(name: string | null | undefined): string {
  return norm((name ?? '').replace(/\([^)]*\)/g, ' ')).replace(/^the\s+/, '').trim()
}

const LONDON_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' })
function londonParts(iso: string): { day: string; minutes: number | null } {
  const p = LONDON_TIME.formatToParts(new Date(iso))
  const g = (t: string) => p.find(x => x.type === t)?.value ?? ''
  const minutes = Number(g('hour')) * 60 + Number(g('minute'))
  // Midnight London = "time not announced" site-wide.
  return { day: `${g('year')}-${g('month')}-${g('day')}`, minutes: minutes === 0 ? null : minutes }
}

/**
 * Start times this close are the same performance (a feed's door time vs the stage time). One number for the whole
 * site: the merge job, the importers and the Gigsberg and See Tickets matchers all use it.
 */
export const SAME_SHOW_MINUTES = 45
/** Start times further apart than this are another performance of the same act (early / late show, matinee). */
export const OTHER_PERFORMANCE_MINUTES = 90

/** Start time in minutes after midnight London, null when not announced (stored as midnight). */
export function londonStartMinutes(iso: string): number | null { return londonParts(iso).minutes }
export function londonDay(iso: string): string { return londonParts(iso).day }
