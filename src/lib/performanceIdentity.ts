// THE rule for "are these two listings the same performance?" (Stage 3, 31 Dec 2026). Before it, nine places each had
// their own: skipReason and venueBusy (feed import), decide (See Tickets and StubHub matching), decideMatch (Gigsberg),
// isSameShow (council import, merge job), alreadyListed (theatre imports), facts_duplicate_groups, event_canonical_base
// (SQL), findActFolds and groupMultiDay (facts check). They disagreed: StubHub's 19:30 Cinderella was "matched" to the
// 14:30 page, while a Cinderella in another theatre stopped whole days from being listed.
//
// Four things are kept apart, in this order:
//   offer        one seller's page, known by the seller's own id (ProviderRef). The id is the identity: a changed title,
//                address, date or web page is an UPDATE of the same offer, never a new one.
//   performance  one start time, of one show, in one building.
//   event        the show itself (title, act): shared by its performances. Never enough to merge anything.
//   venue        the building (venueFamily.ts).
// The answer is 'same', 'different' or 'uncertain'. Uncertain is never acted on: a person decides.
// Pure module (relative imports only) so it runs under node --test.
import { OTHER_PERFORMANCE_MINUTES, SAME_SHOW_MINUTES, actName, actTitle, londonDay as readDay, londonStartMinutes as readMinutes, sameBuilding as compareBuildings, venueBuildingName, type VenueLike } from './venueFamily.ts'
import { isExtraTitle, PACKAGE_TITLE } from './eventTitles.ts'
import { stubhubEventId } from './stubhubMoves.ts'

// One run compares the same few thousand venues and dates over and over. Answers are kept, up to a limit.
function remember<A extends unknown[], R>(key: (...a: A) => string, fn: (...a: A) => R): (...a: A) => R {
  const seen = new Map<string, R>()
  return (...a) => {
    const k = key(...a)
    if (seen.has(k)) return seen.get(k)!
    if (seen.size > 200_000) seen.clear()
    const r = fn(...a); seen.set(k, r); return r
  }
}
const venueNo = new Map<string, number>()
const venueKey = (v: VenueLike) => { const k = [v.id, v.name, v.city, v.postcode, v.lat, v.lng].join('\u0000'); let i = venueNo.get(k); if (i === undefined) venueNo.set(k, i = venueNo.size); return i }
export const londonDay = remember((iso: string) => iso, readDay)
/** Minutes after midnight, or null when no start is given: midnight, and 23:59, which feeds send as "some time that day"
 *  (See Tickets: Tom Jones at Pier Head, the Classic Motor Show and every festival, all at 23:59). */
export const londonStartMinutes = remember((iso: string) => iso, (iso: string) => { const m = readMinutes(iso); return m === 23 * 60 + 59 ? null : m })
// With its town taken off, "Derby Theatre" is only "theatre", which is inside every theatre's name: London's Courtyard
// Theatre came out the same building as fifty others. Such a name matches only a name that holds all of it, town and all.
const COMMON_NAME = /^(?:(?:little|new|old|royal|town|city|great|art|arts|community|leisure|students?|student|union|sports?|main) )*(?:theatre|playhouse|hall|arena|academy|stadium|ground|museum|library|cathedral|church|chapel|university|college|school|castle|park|club|centre|center|gallery|pavilion|racecourse|market|union|institute|studios?|house|square|gardens?|hotel|cinema|campus|barn|abbey|guildhall|corn exchange|exhibition centre|conference centre)$/
const plainName = (v: VenueLike) => fold(v.name ?? '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').replace(/\b(the|at|of)\b/g, ' ').replace(/\s+/g, ' ').trim()
export const sameBuilding = remember((a: VenueLike, b: VenueLike) => `${venueKey(a)}/${venueKey(b)}`, (a: VenueLike, b: VenueLike) => {
  const how = compareBuildings(a, b)
  // Sellers add "Arena": "The O2" and "The O2 Arena". Only for a name that stands by itself: a number in it, or two words.
  if (!how) { const [x, y] = [plainName(a), plainName(b)].sort((p, q) => p.length - q.length); if (y === `${x} arena` && (/\d/.test(x) || x.includes(' ')) && (a.city ?? '').toLowerCase() === (b.city ?? '').toLowerCase()) return 'name' }
  if (how !== 'name') return how
  const towns = [a.city, b.city].filter(Boolean).join(' '), na = venueBuildingName(a.name, towns), nb = venueBuildingName(b.name, towns)
  if (na === nb || !(COMMON_NAME.test(na) || COMMON_NAME.test(nb))) return how
  const pa = ` ${plainName(a)} `, pb = ` ${plainName(b)} `
  if (pa.trim().includes(' ') && pb.includes(pa) || pb.trim().includes(' ') && pa.includes(pb)) return how
  return compareBuildings({ ...a, name: 'a' }, { ...b, name: 'b' })   // the postcode or the map may still say so
})

export type Provider = 'ticketmaster' | 'see_tickets' | 'gigsberg' | 'stubhub' | 'spektrix' | 'council' | 'organiser'
/** One seller's (or source's) own id for one performance. */
export interface ProviderRef {
  provider: Provider
  /** Whose system it is: the theatre ("derby_theatre"), the site ("bradford_council|visitbradford.com"), the seller. Ids and
   *  silence mean something only inside it. */
  source: string
  /** The provider's full id, character for character. */
  id: string
  /** Set when the id is NOT the provider's own full performance id. page: a web address, which can carry several
   *  performances or be reused. number: only the number part of a Spektrix id (HOME's booking links hold no more). */
  basis?: 'page' | 'number'
}
export const refKey = (r: ProviderRef) => `${r.provider}/${r.source}:${r.id}`
export const sameSource = (a: ProviderRef, b: ProviderRef) => a.provider === b.provider && a.source === b.source

/** A web address without tracking, so the same page always gives the same id. Its path keeps its capitals (they can matter). The part after # is kept: theatre feeds put the performance there. */
export function pageId(url: string): string {
  try {
    const u = new URL(url)
    const keep = [...u.searchParams].filter(([k]) => !/^(utm_|gclid|fbclid|aff|ref$|awc$)/i.test(k)).map(([k, v]) => `${k}=${v}`).sort().join('&')
    return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${keep ? `?${keep}` : ''}${u.hash}`
  } catch { return url.trim() }
}

/**
 * A theatre's own performance id (Spektrix instance), which outlives its web page. Sister Act, Derby Theatre: the rows
 * were stored under the page "sisters-360"; when the right page appeared the same 7 instances looked new, could not be
 * added (the slug was taken) and the stored ones were cancelled.
 */
export function spektrixInstanceId(sourceUrl: string | null | undefined): string | null {
  return /#(\d{3,}[A-Z]{10,})$/.exec(sourceUrl ?? '')?.[1] ?? null
}

export interface EventRefsInput { id: string; source: string | null; source_url: string | null; ticketmaster_id: string | null; slug?: string | null }
/** The id under which the event's own source knows it. Null when only a person can tell (hand-made rows). */
export function ownRef(e: EventRefsInput): ProviderRef | null {
  if (!e.source) return e.ticketmaster_id ? { provider: 'ticketmaster', source: 'ticketmaster', id: e.ticketmaster_id } : null
  if (e.source === 'organiser') return { provider: 'organiser', source: 'organiser', id: e.id }
  const instance = spektrixInstanceId(e.source_url)
  if (instance) return { provider: 'spektrix', source: e.source, id: instance }
  const number = /[?&]EventInstanceId=(\d+)/i.exec(e.source_url ?? '')?.[1]
  if (number) return { provider: 'spektrix', source: e.source, id: number, basis: 'number' }
  if (e.source === 'stubhub') { const id = stubhubEventId(e.source_url) ?? stubhubEventId(e.slug); return id ? { provider: 'stubhub', source: 'stubhub', id } : null }
  if (!e.source_url) return null
  const id = pageId(e.source_url)
  if (e.source === 'see_tickets' || e.source === 'gigsberg') return { provider: e.source, source: e.source, id, basis: 'page' }   // withSellerId gives the real one
  if (!/_council$/.test(e.source)) return null   // hand-made imports
  // Several sites feed one "derby_council": each site is its own source.
  return { provider: 'council', source: `${e.source}|${id.split(/[/?#]/)[0]}`, id, basis: 'page' }
}

/** Seller pages know themselves only by address. Their catalogue has the seller's id for that address, so use that. */
export function withSellerId(ref: ProviderRef | null, idByPage: Map<string, string>): ProviderRef | null {
  const id = ref?.basis === 'page' ? idByPage.get(`${ref.provider}/${ref.id}`) : undefined
  return ref && id ? { provider: ref.provider, source: ref.source, id } : ref
}

// ── What the listing says it is ─────────────────────────────────────────────

export type Product =
  | 'show'        // an ordinary ticket for the performance
  | 'package'     // hospitality, VIP, hotel bundle...: sold against a performance, never one itself
  | `entry:${string}`   // a named kind of entry to an attraction (peak, standard, flexible...): its own product

const ENTRY_KIND = /\b(off[\s-]?peak|super[\s-]?peak|peak|standard|flexi(?:ble|time)?|any\s?time|open\s?dated?|fast[\s-]?track|priority)(?=\s*(?:(?:entry|admission|ticket)s?\b)?\s*$)/i
// Getting there, parking and sleeping are sold beside a show and are not one: "Ronan Keating & Blue - Westonbirt - Bus".
const EXTRA_WORD = String.raw`(?:return |official |single )?(?:bus|buses|coach|coaches|minibus|shuttle|shuttle bus(?:es)?|travel|transport|transfers?|train|parking|car ?park(?:ing)?|park and ride|camping|campervans?|glamping|accommodation|hotel|lockers?|cloakroom|merch(?:andise)?)`
const NOT_ADMISSION = new RegExp([String.raw`(?:\s[-–—|:]\s*|:\s*|\()${EXTRA_WORD}(?: (?:pass|ticket|package|only|add[- ]?on|from [a-z ]+))*\s*\)?\s*$`, String.raw`^(?:happy bus|big green coach|national express|coach travel|bus to|coach to|\d night camping)\b`, String.raw`\b(?:shuttle bus(?:es)?|car ?park(?:ing)?|parking|coach (?:travel|ticket|transfer|package)s?|locker hire)\b`].join('|'), 'i')
export const isNotAdmission = (title: string) => NOT_ADMISSION.test(title.trim())
export function productOf(title: string): Product {
  const kind = ENTRY_KIND.exec(title.trim())
  if (kind) return `entry:${kind[1].toLowerCase().replace(/[\s-]+/g, '').replace(/^flexi.*/, 'flexible')}`
  if (PACKAGE_TITLE.test(title) || isExtraTitle(title) || isNotAdmission(title)) return 'package'
  return 'show'
}

const fold = (s: string) => s.toLowerCase().replace(/['’`´]/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ø/g, 'o')
// Words that never tell two shows apart. "women", "u21", "matinee", "queen" do, so they are not here.
const FILLER = new Set(('the a an and of in at on by for to with from presents present presented live tour uk world show shows tickets ticket event concert special guests guest plus feat ft featuring '
  + 'v vs versus x part official performance performances on stage day night evening fc afc cf').split(' '))
/** The words that say what the show is, without years, filler, and the town or building it is in. */
export const titleWords = remember((title: string, place?: string) => `${title}\u0000${place ?? ''}`, (title: string, place: string = ''): Set<string> => {
  const skip = new Set(fold(place).split(/[^a-z0-9]+/))
  const words = fold(title).replace(/\b(\d{1,2})(?:[.:]00)?\s*(?:pm|o\s?clock)\b/g, '$1pm').replace(/\b(men|women|lad(?:y|ie))s?\b/g, m => m.replace(/s$/, '')).split(/[^a-z0-9]+/).filter(Boolean)
  const kept = words.filter(w => !FILLER.has(w) && !/^20[2-4]\d$/.test(w) && !skip.has(w))
  return new Set(kept.length ? kept : words.filter(w => !/^20[2-4]\d$/.test(w)))
})
const DAY_NO = /\b(?:day|night|week|part|session)\s*(\d{1,2}|one|two|three|four)\b/i
const AUDIENCE = /\b(women|woman|ladies|girls|mens?|boys|under[\s-]?\d\d|u\d\d|relaxed|schools?|signed|bsl|captioned|adults?|over[\s-]?\d\d)(?:['’]?s)?\b/i
const marker = (re: RegExp, t: string) => re.exec(t)?.[1]?.toLowerCase().replace(/[\s-]+/g, '') ?? null

/** "(6pm)" / "(8pm)", "7pm Show" / "7 O'Clock Show": the hour a title names, or null. */
const hourNamed = (t: string) => { const m = /\b(\d{1,2})(?:[.:](\d\d))?\s*(?:pm|o['’]?clock)\b/i.exec(t); return m ? `${Number(m[1]) % 12}:${m[2] ?? '00'}` : null }
/** The titles themselves rule out one show: day 1 / day 2, men's / women's, "(6pm)" / "(8pm)". */
export function saysTwoShows(a: string, b: string): boolean {
  const da = marker(DAY_NO, a), db = marker(DAY_NO, b), ma = marker(AUDIENCE, a), mb = marker(AUDIENCE, b)
  const ha = hourNamed(a), hb = hourNamed(b)
  return !!(ha && hb && ha !== hb) || !!(da && db && da !== db) || !!(ma && mb && ma[0] !== mb[0])
}

const run = remember((s: string) => s, (s: string) => fold(s).replace(/\band\b/g, '').replace(/[^a-z0-9]/g, ''))
/** Cheap first look: no word in common and neither inside the other. Settles nearly every pair of one day's listings. */
function mightRelate(a: string, b: string): boolean {
  const y = titleWords(b)
  for (const w of titleWords(a)) if (y.has(w)) return true
  const ra = run(a), rb = run(b)
  return ra === rb || ra.length >= 6 && rb.includes(ra) || rb.length >= 6 && ra.includes(rb)
}
/**
 * How two titles relate. 'conflict' = each names something the other does not ("Tribute to Queen" / "Tribute to Adele",
 * men's / women's), so they are two shows however alike they look. A title is never a reason to merge, only not to.
 */
export function titleRelation(a: string, b: string, place = ''): 'equal' | 'contained' | 'conflict' | 'unrelated' {
  if (saysTwoShows(a, b)) return 'conflict'
  if (!mightRelate(a, b)) return 'unrelated'
  const x = titleWords(a, place), y = titleWords(b, place)
  const squash = (s: Set<string>) => [...s].sort().join('')
  const ra = run(a), rb = run(b)
  if (ra === rb) return 'equal'
  // One shared word is thin: "Glee Club" and "Glee Night" are only alike unless one title is inside the other.
  if (squash(x) === squash(y)) return x.size > 1 || ra.includes(rb) || rb.includes(ra) ? 'equal' : 'contained'
  const shared = [...x].filter(w => y.has(w)).length
  if (!shared) return ra.length >= 6 && rb.includes(ra) || rb.length >= 6 && ra.includes(rb) ? 'contained' : 'unrelated'
  if (shared === x.size || shared === y.size) return 'contained'
  return 'conflict'
}

// ── The rule ────────────────────────────────────────────────────────────────

export interface Listing {
  title: string
  /** ISO. Midnight UK time means "no time given", as everywhere on the site. */
  start: string
  /** What `start` is, when the source says. Unlabelled feed times are left out: they can be either. */
  timeIs?: 'start' | 'doors'
  /** The doors time, when known apart from the start. */
  doors?: string | null
  venue: VenueLike
  ref?: ProviderRef | null
  /** Acts the source names, when it does. */
  acts?: string[]
  /** The source files it under sport. */
  sport?: boolean
}
/**
 * A match between two sides, which has one start that day, so two times mean it moved. "A v B" alone proves nothing (Derek V
 * Derek is a play, 90s vs 00s a club night): it also needs the sport or competition named, a team on BOTH sides, or a
 * source that files it under sport. Without that the ordinary rules for shows apply.
 */
export const isFixture = (title: string, sport = false): boolean => {
  if (!VERSUS.test(title) || NOT_A_MATCH.test(title)) return false
  if (sport || COMPETITION.test(title)) return true
  const [home, ...away] = title.split(/\s(?:v|vs|versus)\.?\s/i)
  return TEAM.test(home) && away.some(t => TEAM.test(t))
}
const VERSUS = /\S\s+(?:v|vs|versus)\.?\s+[^\s\-–—:|,(]/i   // not "Murder Trial Tonight V - Death...", which is a five
const NOT_A_MATCH = /\b(music|songs?|tribute|candlelight|concert|orchestra|tour|dj|party|rave|comedy|musical|seconds|matin[eé]e)\b/i
const COMPETITION = /\b(?:football|soccer|rugby|cricket|netball|(?:ice )?hockey|basketball|boxing|tennis|snooker|darts|premier league|super league|champions league|europa league|conference league|nations league|isthmian league|league (?:one|two|cup)|championship|premiership|(?:fa|efl|carabao|champions|challenge|european|world|one day) cup|six nations|ashes|test match|(?:i?t20|odi)s?|nba|nfl|nhl|uefa|a?fc|cfc|rl?fc)\b/i
// Names only teams use in these listings, and the nations. One of them on one side is not enough: "Indie vs Britpop United".
const TEAM = /\b(?:united|city|town|rovers|wanderers|athletic|albion|hotspur|county|rangers|orient|alexandra|argyle|villa|wednesday|hamlet|dons|north end|nottingham forest|crystal palace|port vale|arsenal|chelsea|liverpool|everton|fulham|brentford|burnley|sunderland|middlesbrough|southampton|portsmouth|millwall|watford|reading|barnsley|blackpool|bournemouth|brighton|gillingham|rochdale|chesterfield|bromley|stevenage|wrexham|walsall|barrow|tottenham|newcastle|leeds|west ham|celtic|hearts|hibernian|aberdeen|kilmarnock|motherwell|falkirk|livingston|st\.? mirren|st\.? johnstone|dundee|saracens|harlequins|trailfinders|loughborough|gloucester|northampton|munster|leinster|ulster|connacht|ospreys|scarlets|edinburgh|bears|sharks|tigers|chiefs|saints|falcons|warriors|giants|steelers|steeldogs|devils|blaze|stars|flyers|clan|flames|storm|panthers|lions|lionesses|foxes|hawks|spitfires|eagles|rapids|lightning|outlaws|steelbacks|thunder|rhinos|riders|phantoms|wildcats|bison|pitbulls|seahawks|knights|raiders|durham|essex|kent|surrey|sussex|middlesex|somerset|glamorgan|[a-z]{4,}shire|england|scotland|wales|ireland|france|italy|spain|germany|portugal|netherlands|belgium|norway|denmark|sweden|australia|new zealand|south africa|pakistan|india|sri lanka|west indies|bangladesh|argentina|brazil|usa)\b/i
/** Whether a listing is a match, with what its source files it under. */
export const isMatch = (l: Pick<Listing, 'title' | 'sport'>): boolean => isFixture(l.title, l.sport)
const ODD_HOUR_MINUTES = 9 * 60
/** Closer than this, one seller's two ids are more likely one show entered twice (19:45 / 19:46) than two starts. */
export const NEAR_DUPLICATE_MINUTES = 5
export interface Verdict { verdict: 'same' | 'different' | 'uncertain'; why: string }
const same = (why: string): Verdict => ({ verdict: 'same', why }), different = (why: string): Verdict => ({ verdict: 'different', why }), uncertain = (why: string): Verdict => ({ verdict: 'uncertain', why })

/**
 * `several`: whether any one source lists two or more performances of the show at that venue that day. Leave it out when
 * not known. It settles two cases that cannot be settled from the pair alone:
 *   - no time on one side: with a matinee and an evening on sale, "some time on Saturday" fits both;
 *   - times far apart from two sources: two performances if there are two, otherwise more likely one of them is wrong
 *     (Nickelback, Birmingham: doors 17:30 from the seller, 19:30 from the tourism site).
 */
export function comparePerformance(a: Listing, b: Listing, ctx: { several?: boolean } = {}): Verdict {
  // The provider's own id settles it. A shared page address only does when the start agrees too.
  if (a.ref && b.ref && refKey(a.ref) === refKey(b.ref) && (a.ref.basis !== 'page' || a.start === b.start)) return same('the same seller id')
  if (londonDay(a.start) !== londonDay(b.start)) return different('another day')
  if (!mightRelate(a.title, b.title) && !a.acts?.length && !b.acts?.length) return different('another show')
  const pa = productOf(a.title), pb = productOf(b.title)
  if (pa !== pb) return different(`another kind of ticket (${pa} / ${pb})`)
  const building = sameBuilding(a.venue, b.venue)
  if (!building) return different('another building')
  const ta = londonStartMinutes(a.start), tb = londonStartMinutes(b.start)
  const gap = ta !== null && tb !== null ? Math.abs(ta - tb) : null
  // A match is played once a day, and no show starts at 07:30: there a gap means a moved or mistyped time.
  const sport = isMatch(a) || isMatch(b), oneOff = isFixture(a.title, sport) && isFixture(b.title, sport), odd = [ta, tb].some(t => t !== null && t < ODD_HOUR_MINUTES)
  const far = gap !== null && gap > OTHER_PERFORMANCE_MINUTES, sameSeller = !!a.ref && !!b.ref && sameSource(a.ref, b.ref)
  if (far && !oneOff && !odd && (sameSeller || ctx.several !== false)) return different(`another performance (${gap} minutes apart)`)
  const place = [a.venue.city, b.venue.city, a.venue.name, b.venue.name].filter(Boolean).join(' ')
  const title = titleRelation(a.title, b.title, place)
  const names = (l: Listing) => (l.acts ?? []).map(actName).filter(n => n.length >= 3)
  const actIn = (l: Listing, t: string) => names(l).some(n => ` ${actTitle(t)} `.includes(` ${n} `) || ` ${fold(t)} `.includes(` ${n} `))
  if (saysTwoShows(a.title, b.title)) return different('the titles say two shows')
  if (title === 'unrelated' && !actIn(a, b.title) && !actIn(b, a.title)) return different('another show')
  if (far) return uncertain(oneOff ? `${gap} minutes apart: a match is played once, so its time moved` : odd ? `${gap} minutes apart, one of them before 9am: likely a mistyped time` : `${gap} minutes apart, and no source lists two performances that day`)
  // One room, one time, but each title names something the other doesn't: a renamed tour, or one of them is out of date.
  if (title === 'conflict') return gap !== null && gap > SAME_SHOW_MINUTES ? different('each title names something the other does not') : uncertain('each title names something the other does not')
  // One seller with two ids means two things on sale, unless it is plainly the same listing twice.
  if (sameSeller && gap !== null && gap >= NEAR_DUPLICATE_MINUTES && !oneOff) return different(`another performance (one seller sells both, ${gap} minutes apart)`)
  // (Two addresses on one site are weaker than two ids: a site often has two pages for one night.)
  const twoPages = a.ref?.provider === 'council' && b.ref?.provider === 'council'
  if (sameSeller && !(gap === 0 && title === 'equal' && (building === 'venue' || building === 'name' && twoPages))) return uncertain('one seller lists both, under two ids')
  // Two different times are one performance only on evidence: one is stated to be the doors of the other.
  const doorsAndStart = gap !== null && gap > 0 && (isDoorsOf(a, b) || isDoorsOf(b, a))
  if (building === 'place' || building === 'postcode' || building === 'coords') {
    if (!(title === 'equal' && (gap === 0 || doorsAndStart))) return uncertain(`the building is only a likely match (${building})`)
  }
  if (gap === null) {
    if (ta === tb && title === 'equal') return same('the same show and day, no time given by either')
    return ctx.several === false ? same('the only performance that day; one side gives no time') : uncertain('one side gives no time')
  }
  if (gap === 0) return same('the same start')
  if (doorsAndStart) return same(`${gap} minutes apart: stated doors and start`)
  if (a.timeIs === 'start' && b.timeIs === 'start' && !oneOff) return different(`another performance (two stated starts, ${gap} minutes apart)`)
  return uncertain(`${gap} minutes apart, and nothing says one is the doors time`)
}

/** `a` gives the doors time of `b`: b states those doors, or a says "doors" and b says "start". Never guessed from the gap. */
function isDoorsOf(a: Listing, b: Listing): boolean {
  const doors = londonStartMinutes(a.start), start = londonStartMinutes(b.start)
  if (doors === null || start === null || doors >= start || a.timeIs === 'start') return false
  return (!!b.doors && londonDay(b.doors) === londonDay(b.start) && londonStartMinutes(b.doors) === doors) || (a.timeIs === 'doors' && b.timeIs === 'start')
}

export interface Placed<T> { page: T | null; verdict: 'same' | 'uncertain' | 'none'; why: string; ids: T[] }
/**
 * Which of the day's pages a row belongs on. Exactly one possible page, or it is a question: never "the first that fits".
 * A page at another stated time is not a rival of a page at the row's own time (10:00 and 10:15 entry both listed).
 */
export function placeOn<T extends Listing>(row: Listing, pages: T[], ctx: { several?: boolean }): Placed<T> {
  const seen = pages.map(p => ({ p, v: comparePerformance(row, p, ctx) }))
  const fits = seen.filter(x => x.v.verdict === 'same'), maybe = seen.filter(x => x.v.verdict === 'uncertain')
  const at = londonStartMinutes(row.start)
  const rivals = maybe.filter(x => { const m = londonStartMinutes(x.p.start); return m === null || at === null || m === at })
  if (fits.length === 1 && !rivals.length) return { page: fits[0].p, verdict: 'same', why: fits[0].v.why, ids: [fits[0].p] }
  if (fits.length) return { page: null, verdict: 'uncertain', why: 'fits more than one page', ids: [...fits, ...rivals].map(x => x.p) }
  if (maybe.length) return { page: null, verdict: 'uncertain', why: maybe[0].v.why, ids: maybe.map(x => x.p) }
  return { page: null, verdict: 'none', why: 'no page for this performance', ids: [] }
}

/**
 * The start a Ticketmaster listing really gives. Its own `dateTime` is worked out from the venue's time zone, which is
 * wrong for some venues: 319 Twist Museum listings were stored at 23:00 the evening before. The local date and time are
 * what the promoter typed, so they win; no time means no time, never 19:00.
 */
export function ticketmasterStart(start: { localDate?: string; localTime?: string; dateTime?: string; noSpecificTime?: boolean; timeTBA?: boolean } | undefined, toUtc: (date: string, time: string | null) => string): string | null {
  if (!start) return null
  if (start.localDate) return toUtc(start.localDate, start.noSpecificTime || start.timeTBA ? null : start.localTime ?? null)
  return start.dateTime ?? null
}
