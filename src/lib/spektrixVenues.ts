// Venue-run shows from theatres that sell through Spektrix (24 Dec 2026: Derby Theatre's own production The Railway
// Children, 27 Nov 2026 – 2 Jan 2027, was missing entirely, and we listed 12 of its 62 upcoming shows).
//
// Spektrix gives every client a public website API (https://system.spektrix.com/<client>/api/v3/events and
// /events/<id>/instances), the same data the theatre's own site uses. We only list what the theatre has marked for
// third-party listings (event attribute "ThirdPartyListings" = true); a client without that flag is not imported and
// is reported, because there is then no sign the theatre wants other sites to list its shows.
//
// One row per performance (instance), keyed by "<theatre's own show page>#<instance id>" so a re-run updates the
// same rows, and a show already on the site from Ticketmaster or See Tickets (same venue, same start within 10
// minutes) is not added a second time. This file is pure (no network, no database) so every rule is tested.

export interface SpektrixVenueConfig {
  client: string              // Spektrix client name, e.g. "derbytheatre"
  source: string              // events.source value, e.g. "derby_theatre"
  venueSlug: string           // our venue page (venues.slug)
  city: string
  siteSitemaps: string[]      // the theatre's own sitemaps of show pages (for each show's page address)
  sitePagePrefix: string      // show pages live under this address
  /** true: only shows the theatre marks ThirdPartyListings. false: the theatre's Spektrix has no such flag at all, so
   *  public main shows are listed (as its own site lists them) and the report says the flag is absent. */
  requireThirdPartyFlag: boolean
  /** Which of the theatre's events are stage shows (HOME also sells films, exhibitions and talks). Default: all. */
  include?: (ev: SpektrixEvent) => boolean
  /** Booking page for one performance, from the numeric part of its Spektrix instance id. Used as the show's link when
   *  the theatre's own pages cannot be read (HOME's site answers automated visitors with a bot check, which we never
   *  get past; its Spektrix booking pages are the ones its own site links to). */
  bookingUrl?: (instanceNo: string) => string
}

/** Not shows: on-demand streams, access tours, rehearsals, group/school bookings, booking add-ons, fairs. */
export const ANCILLARY = /\b(on demand|touch tour|open rehearsal|set tour|schools?\s*&?\s*groups?|secure my booking|wedding fayre|gift voucher|membership|backstage tour|workshops?|masterclass|lounge experience|business club|young company|choir|writers'? room|ensemble|curtain raiser|meet (?:&|and) greet|dedicate a seat|co-working|classes|course)\b/i
/** Spektrix artform labels that are not public shows (25 Dec 2026: Nottingham Playhouse workshops, tours, bar packages). */
const NOT_A_SHOW_ARTFORM = /^(workshops?|tours\/walks|child workshops|adult workshops)/i

export const SPEKTRIX_VENUES: SpektrixVenueConfig[] = [
  {
    client: 'derbytheatre', source: 'derby_theatre', venueSlug: 'derby-theatre-derby', city: 'Derby',
    siteSitemaps: ['https://derbytheatre.co.uk/event-sitemap.xml'], sitePagePrefix: 'https://derbytheatre.co.uk/event/',
    requireThirdPartyFlag: true,
  },
  {
    // 24 Dec 2026: Aladdin (27 Nov 2026 - 16 Jan 2027) was missing from Nottingham's panto page. The Playhouse's
    // Spektrix has no ThirdPartyListings flag; its robots.txt sets no limits.
    client: 'nottinghamplayhouse', source: 'nottingham_playhouse', venueSlug: 'nottingham-playhouse-nottingham', city: 'Nottingham',
    siteSitemaps: ['https://nottinghamplayhouse.co.uk/event-sitemap.xml', 'https://nottinghamplayhouse.co.uk/event-sitemap2.xml'],
    sitePagePrefix: 'https://nottinghamplayhouse.co.uk/events/',
    requireThirdPartyFlag: false,
  },
  {
    // 27 Dec 2026 (Siegfried's Manchester check): The Sorcerer's Apprentice (27 Nov - 2 Jan, 7 performances left) was
    // missing and Fireman Sam Live had one date with no time. HOME's Spektrix has no ThirdPartyListings flag; it sells
    // films, exhibitions and talks too, so only theatre performances (ShowType Theatre, event type Performance) are
    // listed, and school-only performances are left out. Links go to the performance's HOME booking page.
    client: 'home', source: 'home_manchester', venueSlug: 'home-manchester-manchester', city: 'Manchester',
    siteSitemaps: [], sitePagePrefix: 'https://www.homemcr.org/whats-on/',
    requireThirdPartyFlag: false,
    include: ev => ev.attribute_ShowType === 'Theatre' && ev.attribute_IlluminateEventType === 'Performance',
    bookingUrl: n => `https://tickets.homemcr.org/home/website/ChooseSeats.aspx?EventInstanceId=${n}&resize=true`,
  },
]

export interface SpektrixEvent {
  id: string
  name: string
  description?: string | null
  imageUrl?: string | null
  isOnSale?: boolean
  lastInstanceDateTime?: string | null
  attribute_ThirdPartyListings?: boolean | null
  attribute_EventType?: string | null
  attribute_FirstTierArtform?: string | null
  attribute_SecondTierArtform?: string | null
  attribute_ShowType?: string | null
  attribute_IlluminateEventType?: string | null
  attribute_IlluminateSubDiscipline?: string | null
}

/** The theatre's own kind-of-show labels (Derby Theatre: EventType; Nottingham Playhouse: First/SecondTierArtform). */
export function showType(ev: SpektrixEvent): string {
  return [ev.attribute_EventType, ev.attribute_SecondTierArtform, ev.attribute_FirstTierArtform, ev.attribute_IlluminateSubDiscipline].filter(Boolean).join(' / ')
}
export interface SpektrixInstance { id: string; start: string; startUtc?: string | null; cancelled?: boolean; isOnSale?: boolean; attribute_SchoolsPerformance?: boolean | null }

export interface PlannedPerformance {
  /** The theatre's own id for this performance, in full. This, not the page address, is what identifies it. */
  instanceId: string
  title: string
  startUtc: string
  sourceUrl: string
  pageUrl: string
  category: 'theatre' | 'comedy' | 'family' | 'concert'
  description: string | null
  imageUrl: string | null
}

/** "The Railway Children [2026]" -> "The Railway Children"; trailing course labels after the year tag go too. */
export function cleanShowName(name: string): string {
  return name.replace(/\s*\[(?:19|20)\d\d\].*$/, '').replace(/\s+/g, ' ').trim()
}

export function slugOf(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[‘’'*]/g, '').replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

const STOP = new Set(['the', 'and', 'a', 'an', 'of', 'in', 'by', 'at', 'presents', 'presented', 'production', 'uod'])
const stem = (t: string) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t)   // "strongs" / "streets"
const words = (slug: string) => slug.split('-').filter(t => t && !STOP.has(t) && !/^\d+$/.test(t)).map(stem)
const sig = (slug: string) => new Set(words(slug))
const suffixNo = (slug: string) => Number(slug.match(/-(\d+)$/)?.[1] ?? 0)

/**
 * The theatre's own page for a show. Page addresses are written by its editors ("layton-williams-live" for "Layton
 * Live", "michael-akadiri-dont-call-me-uncle"), so: an exact slug, else the page whose words are all in the show name
 * or whose words contain all of the show name (at least two words shared), taking the closest; a tie is not guessed.
 */
export function pageForShow(name: string, pageUrls: string[], prefix: string): string | null {
  const want = slugOf(cleanShowName(name))
  if (!want) return null
  const pages = pageUrls.filter(u => u.startsWith(prefix)).map(u => ({ u, slug: u.slice(prefix.length).replace(/\/$/, '').split('/').pop() ?? '' }))
  const exact = pages.find(p => p.slug === want)
  if (exact) return exact.u
  const w = sig(want)
  const lead = words(want)
  let best: { u: string; slug: string; score: number; extra: number } | null = null, tie = false
  for (const p of pages) {
    const s = sig(p.slug)
    const shared = [...s].filter(t => w.has(t)).length
    const subset = shared === s.size || shared === w.size
    // One shared word only counts when the page is named by the show's opening word(s): "faith" for "Faith: The
    // George Michael Legacy".
    const opening = shared === s.size && words(p.slug).every((t, i) => lead[i] === t)
    if (!subset || s.size === 0 || (shared < Math.min(2, w.size) && !opening)) continue
    const extra = s.size + w.size - 2 * shared
    if (!best || shared > best.score || (shared === best.score && extra < best.extra)) { best = { u: p.u, slug: p.slug, score: shared, extra }; tie = false }
    else if (shared === best.score && extra === best.extra) {
      // The same page name twice ("julian-clary", "julian-clary-2"): the site's newer copy carries the higher number.
      if (sig(p.slug).size === sig(best.slug).size && [...sig(p.slug)].every(t => sig(best!.slug).has(t))) {
        if (suffixNo(p.slug) > suffixNo(best.slug)) best = { u: p.u, slug: p.slug, score: shared, extra }
      } else tie = true
    }
  }
  return best && !tie ? best.u : null
}

export function categoryFor(eventType: string | null | undefined): PlannedPerformance['category'] {
  const t = (eventType ?? '').toLowerCase()
  if (/comed/.test(t)) return 'comedy'
  if (/family|children|\bcyp\b/.test(t)) return 'family'   // HOME: "CYP Theatre" = children and young people
  if (/music(?!al)|concert|gig|rock|pop|jazz|folk|classical/.test(t)) return 'concert'
  return 'theatre'
}

/** Instance start as UTC ISO: startUtc when given, else the UK wall-clock start converted. */
export function instanceStartUtc(i: SpektrixInstance): string | null {
  const raw = i.startUtc ? (/[zZ]|[+-]\d\d:?\d\d$/.test(i.startUtc) ? i.startUtc : `${i.startUtc}Z`) : null
  const d = raw ? new Date(raw) : null
  if (d && !Number.isNaN(d.getTime())) return d.toISOString()
  const m = i.start?.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/)
  if (!m) return null
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])
  const off = (ms: number) => {
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms))
    const g = (t: string) => Number(p.find(x => x.type === t)?.value)
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute')) - Math.floor(ms / 60000) * 60000
  }
  return new Date(guess - off(guess - off(guess))).toISOString()
}

export type SkipReason = 'not a stage show (film, exhibition, talk)' | 'no third-party listing permission' | 'no show page on the theatre\'s site' | 'no future performances' | 'not a show (stream, tour, add-on)'
export interface ShowPlan { name: string; reason?: SkipReason; performances: PlannedPerformance[] }

/** What to list for one show, or why not. Only future, non-cancelled performances; nothing is invented from a date range. */
export function planShow(cfg: SpektrixVenueConfig, ev: SpektrixEvent, instances: SpektrixInstance[], pageUrls: string[], now: number): ShowPlan {
  const name = cleanShowName(ev.name)
  if (ANCILLARY.test(ev.name) || NOT_A_SHOW_ARTFORM.test(ev.attribute_FirstTierArtform ?? '') || NOT_A_SHOW_ARTFORM.test(ev.attribute_SecondTierArtform ?? '')) return { name: ev.name.trim(), reason: 'not a show (stream, tour, add-on)', performances: [] }
  if (cfg.include && !cfg.include(ev)) return { name, reason: 'not a stage show (film, exhibition, talk)', performances: [] }
  if (cfg.requireThirdPartyFlag && ev.attribute_ThirdPartyListings !== true) return { name, reason: 'no third-party listing permission', performances: [] }
  const page = cfg.bookingUrl ? null : pageForShow(ev.name, pageUrls, cfg.sitePagePrefix)
  if (!page && !cfg.bookingUrl) return { name, reason: 'no show page on the theatre\'s site', performances: [] }
  const seen = new Set<string>()
  const performances: PlannedPerformance[] = []
  for (const i of instances) {
    if (i.cancelled || i.attribute_SchoolsPerformance === true) continue
    const startUtc = instanceStartUtc(i)
    if (!startUtc || Date.parse(startUtc) < now || seen.has(startUtc)) continue
    seen.add(startUtc)
    performances.push({
      instanceId: i.id,
      ...(cfg.bookingUrl
        ? (() => { const u = cfg.bookingUrl!(i.id.match(/^\d+/)?.[0] ?? i.id); return { sourceUrl: u, pageUrl: u } })()
        : { sourceUrl: `${page}#${i.id}`, pageUrl: page as string }),
      title: name, startUtc, category: categoryFor(showType(ev)),
      description: (ev.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 1200) || null, imageUrl: ev.imageUrl || null,
    })
  }
  performances.sort((a, b) => a.startUtc.localeCompare(b.startUtc))
  return performances.length ? { name, performances } : { name, reason: 'no future performances', performances }
}

/** The performance id inside an address we stored: the full id after #, or for HOME the number its booking link holds. */
export function storedInstance(sourceUrl: string | null | undefined): { full: string | null; number: string | null } {
  const full = /#(\d+[A-Z]+)$/.exec(sourceUrl ?? '')?.[1] ?? null
  return { full, number: full?.match(/^\d+/)?.[0] ?? /[?&]EventInstanceId=(\d+)/i.exec(sourceUrl ?? '')?.[1] ?? null }
}

/** A performance already listed by a ticket seller: same venue, start within 10 minutes. */
export function alreadyListed(startUtc: string, existing: Array<{ start_date: string; source: string | null }>, ownSource: string): boolean {
  const t = Date.parse(startUtc)
  return existing.some(r => r.source !== ownSource && Math.abs(Date.parse(r.start_date) - t) <= 10 * 60_000)
}
