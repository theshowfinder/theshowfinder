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
import { OTHER_PERFORMANCE_MINUTES, SAME_VENUE_TWIN_MINUTES, SAME_SHOW_MINUTES, actName, actTitle, londonDay as readDay, londonStartMinutes as readMinutes, sameBuilding as compareBuildings, type VenueLike } from './venueFamily.ts'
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
export const londonStartMinutes = remember((iso: string) => iso, readMinutes)
export const sameBuilding = remember((a: VenueLike, b: VenueLike) => `${venueKey(a)}/${venueKey(b)}`, compareBuildings)

export type Provider = 'ticketmaster' | 'see_tickets' | 'gigsberg' | 'stubhub' | 'spektrix' | 'council' | 'organiser'
/** One seller's (or source's) own id for one performance. */
export interface ProviderRef { provider: Provider; id: string }
export const refKey = (r: ProviderRef) => `${r.provider}:${r.id}`

/** A web address without tracking, so the same page always gives the same id. The part after # is kept: theatre feeds put the performance there. */
export function pageId(url: string): string {
  try {
    const u = new URL(url)
    const keep = [...u.searchParams].filter(([k]) => !/^(utm_|gclid|fbclid|aff|ref$|awc$)/i.test(k)).map(([k, v]) => `${k}=${v}`).sort().join('&')
    return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${keep ? `?${keep}` : ''}${u.hash}`.toLowerCase()
  } catch { return url.trim().toLowerCase() }
}

/**
 * A theatre's own performance id (Spektrix instance), which outlives its web page. Sister Act, Derby Theatre: the rows
 * were stored under the page "sisters-360"; when the right page appeared the same 7 instances looked new, could not be
 * added (the slug was taken) and the stored ones were cancelled.
 */
export function spektrixInstanceId(sourceUrl: string | null | undefined): string | null {
  const m = /#(\d{3,}[A-Z]{10,})$/.exec(sourceUrl ?? '') ?? /[?&]EventInstanceId=(\d+)/i.exec(sourceUrl ?? '')   // HOME: its booking page
  return m ? m[1] : null
}

export interface EventRefsInput { id: string; source: string | null; source_url: string | null; ticketmaster_id: string | null; slug?: string | null }
/** The id under which the event's own source knows it. Null when only a person can tell (hand-made rows). */
export function ownRef(e: EventRefsInput): ProviderRef | null {
  if (!e.source) return e.ticketmaster_id ? { provider: 'ticketmaster', id: e.ticketmaster_id } : null
  if (e.source === 'organiser') return { provider: 'organiser', id: e.id }
  const instance = spektrixInstanceId(e.source_url)
  if (instance) return { provider: 'spektrix', id: `${e.source}/${instance}` }
  if (e.source === 'stubhub') { const id = stubhubEventId(e.source_url) ?? stubhubEventId(e.slug); return id ? { provider: 'stubhub', id } : null }
  if (!e.source_url) return null
  if (e.source === 'see_tickets' || e.source === 'gigsberg') return { provider: e.source, id: pageId(e.source_url) }
  return { provider: /_council$/.test(e.source) ? 'council' : 'spektrix', id: pageId(e.source_url) }
}

// ── What the listing says it is ─────────────────────────────────────────────

export type Product =
  | 'show'        // an ordinary ticket for the performance
  | 'package'     // hospitality, VIP, hotel bundle...: sold against a performance, never one itself
  | `entry:${string}`   // a named kind of entry to an attraction (peak, standard, flexible...): its own product

const ENTRY_KIND = /\b(off[\s-]?peak|super[\s-]?peak|peak|standard|flexi(?:ble|time)?|any\s?time|open\s?dated?|fast[\s-]?track|priority)(?=\s*(?:(?:entry|admission|ticket)s?\b)?\s*$)/i
export function productOf(title: string): Product {
  const kind = ENTRY_KIND.exec(title.trim())
  if (kind) return `entry:${kind[1].toLowerCase().replace(/[\s-]+/g, '').replace(/^flexi.*/, 'flexible')}`
  if (PACKAGE_TITLE.test(title) || isExtraTitle(title)) return 'package'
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
  venue: VenueLike
  ref?: ProviderRef | null
  /** Acts the source names, when it does. */
  acts?: string[]
}
/** A match between two sides. It has one start that day, so two times mean it moved. */
export const isFixture = (title: string) => /\S\s+(?:v|vs|versus)\.?\s+[^\s\-–—:|,(]/i.test(title) && !NOT_A_MATCH.test(title)
const NOT_A_MATCH = /\b(music|songs?|tribute|candlelight|concert|orchestra|tour|dj|party|rave|comedy|musical|seconds)\b/i   // "The Music of Zimmer vs Williams"; and "Murder Trial Tonight V - Death..." is a five
const ODD_HOUR_MINUTES = 9 * 60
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
  if (a.ref && b.ref && refKey(a.ref) === refKey(b.ref)) return same('the same seller id')
  if (londonDay(a.start) !== londonDay(b.start)) return different('another day')
  if (!mightRelate(a.title, b.title) && !a.acts?.length && !b.acts?.length) return different('another show')
  const pa = productOf(a.title), pb = productOf(b.title)
  if (pa !== pb) return different(`another kind of ticket (${pa} / ${pb})`)
  const building = sameBuilding(a.venue, b.venue)
  if (!building) return different('another building')
  const ta = londonStartMinutes(a.start), tb = londonStartMinutes(b.start)
  const gap = ta !== null && tb !== null ? Math.abs(ta - tb) : null
  // A match is played once a day, and no show starts at 07:30: there a gap means a moved or mistyped time.
  const oneOff = isFixture(a.title) && isFixture(b.title), odd = [ta, tb].some(t => t !== null && t < ODD_HOUR_MINUTES)
  const far = gap !== null && gap > OTHER_PERFORMANCE_MINUTES, sameSeller = !!a.ref && !!b.ref && a.ref.provider === b.ref.provider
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
  if (sameSeller && !(gap === 0 && title === 'equal' && building === 'venue')) return uncertain('one seller lists both, under two ids')
  if (building === 'place' || building === 'postcode' || building === 'coords') {
    if (!(title === 'equal' && gap !== null && gap <= SAME_VENUE_TWIN_MINUTES)) return uncertain(`the building is only a likely match (${building})`)
  }
  if (gap === null) {
    if (ta === tb && title === 'equal') return same('the same show and day, no time given by either')
    return ctx.several === false ? same('the only performance that day; one side gives no time') : uncertain('one side gives no time')
  }
  if (gap <= SAME_VENUE_TWIN_MINUTES) return same('the same start')
  if (gap <= SAME_SHOW_MINUTES) return same(`${gap} minutes apart: doors and start`)
  return uncertain(`${gap} minutes apart: doors and start, or two performances`)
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
