// Extra ticket options for a canonical event.
//
// Premium / VIP / lounge packages and repeat source records for the same
// artist + venue + day are merged into ONE canonical event listing
// (listed_events_with_venue, migration 055/056). Their separate ticket links
// must not be lost, so the canonical event page shows them as additional
// ticket options built here. Pure functions: the page wraps each URL in the
// matching affiliate link (src/lib/affiliate.ts) exactly as it does for the
// canonical event's own links.
import { isExtraTitle } from './eventTitles.ts'
import { titleRelation } from './performanceIdentity.ts'

export interface SiblingEvent {
  id: string
  slug: string
  title: string
  start_date: string
  source: string | null
  tickets_url: string | null
  see_tickets_affiliate_url: string | null
  gigsberg_affiliate_url: string | null
  stubhub_url?: string | null
  ttd_url?: string | null
  doors_time?: string | null
  is_package: boolean
  /** A page joined into this one. Its links moved here then, except a second Ticketmaster listing of the same start. */
  merged_into?: string | null
}

export interface CanonicalHas {
  tickets_url: string | null
  see_tickets_affiliate_url: string | null
  gigsberg_affiliate_url: string | null
  stubhub_url?: string | null
  ttd_url?: string | null
  /** Needed to offer what a joined page still has of its own. */
  id?: string
  title?: string
  start_date?: string
  doors_time?: string | null
}

export type SiblingOfferKind = 'ticketmaster' | 'see_tickets' | 'gigsberg' | 'stubhub' | 'theatre_tickets_direct'
export const OFFER_SELLER: Record<SiblingOfferKind, { name: string; bg: string }> = {
  ticketmaster: { name: 'Ticketmaster', bg: '#026CDF' }, see_tickets: { name: 'See Tickets', bg: '#E4022D' }, gigsberg: { name: 'Gigsberg', bg: '#1a1f6e' },
  stubhub: { name: 'StubHub', bg: '#400078' }, theatre_tickets_direct: { name: 'Theatre Tickets Direct', bg: '#7b1e3a' },
}
const SELLER_LINKS = [
  ['see_tickets_affiliate_url', 'see_tickets', 'st'], ['gigsberg_affiliate_url', 'gigsberg', 'gb'], ['stubhub_url', 'stubhub', 'sh'], ['ttd_url', 'theatre_tickets_direct', 'td'],
] as const

export interface SiblingOffer {
  key: string
  kind: SiblingOfferKind
  label: string
  url: string
  /** Slug of the sibling record the link came from (tracking context). */
  fromSlug: string
}

const MAX_OFFERS = 8
/** Every booking slot of a timed entry has to be reachable from its one place in the lists. */
const MAX_SLOTS = 100

/** "Jimmy Carr - VIP Package" -> "VIP Package". Falls back to "Package". */
export function packageLabel(title: string): string {
  const m = title.trim().match(/^.*\S\s*[-–—:|]\s*([^-–—:|]*\S)\s*$/)
  const tail = m?.[1]?.trim()
  return tail && tail.length <= 60 ? tail : 'Package'
}

function londonTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })
}

/** The same performance, by its start or by the doors time either page gives. */
const at = (a?: string | null, b?: string | null) => !!a && !!b && Date.parse(a) === Date.parse(b)
const sameStart = (s: SiblingEvent, c: CanonicalHas) => at(s.start_date, c.start_date) || at(s.start_date, c.doors_time) || at(s.doors_time, c.start_date)

export function buildSiblingOffers(canonical: CanonicalHas, siblings: SiblingEvent[]): SiblingOffer[] {
  const out: SiblingOffer[] = []
  const seen = new Set<string>()
  if (canonical.tickets_url) seen.add(canonical.tickets_url)
  const has = new Set<SiblingOfferKind>(SELLER_LINKS.filter(([col]) => canonical[col]).map(([, kind]) => kind))

  const push = (o: SiblingOffer) => {
    if (seen.has(o.url) || out.length >= (/ session$/.test(o.label) ? MAX_SLOTS : MAX_OFFERS)) return
    seen.add(o.url)
    out.push(o)
  }

  const ordered = [...siblings].sort((a, b) => a.start_date.localeCompare(b.start_date) || a.slug.localeCompare(b.slug))
  for (const s of ordered) {
    if (s.merged_into) {
      // Only the very same show: an old join may have been a wrong one.
      const twin = s.merged_into === canonical.id && !s.is_package && canonical.title && canonical.start_date && Date.parse(s.start_date) === Date.parse(canonical.start_date) && titleRelation(s.title, canonical.title) === 'equal'
      // A hotel or merchandise bundle joined to its show still sells what it is.
      const act = s.title.split(/\s*[-–—|]\s+|:\s+/)[0], bundle = s.merged_into === canonical.id && isExtraTitle(s.title) && canonical.title && ['equal', 'contained'].includes(titleRelation(act, canonical.title))
      if (bundle && s.tickets_url) push({ key: `tm-${s.id}`, kind: 'ticketmaster', label: packageLabel(s.title), url: s.tickets_url, fromSlug: s.slug })
      else if (twin && s.tickets_url) push({ key: `tm-${s.id}`, kind: 'ticketmaster', label: 'Another Ticketmaster listing', url: s.tickets_url, fromSlug: s.slug })
      continue
    }
    if (s.tickets_url) {
      push({
        key: `tm-${s.id}`,
        kind: 'ticketmaster',
        label: s.is_package ? packageLabel(s.title) : sameStart(s, canonical) ? 'Another Ticketmaster listing' : `${londonTime(s.start_date)} session`,
        url: s.tickets_url,
        fromSlug: s.slug,
      })
    }
    for (const [col, kind, k] of SELLER_LINKS) {
      const url = s[col]
      // A package is named as what it is, and does not stand in for that seller's ordinary tickets.
      if (!url) continue
      if (!s.is_package && has.has(kind)) {
        // The same performance under a second listing of that seller: both are real, so both are offered.
        if (url !== canonical[col] && sameStart(s, canonical)) push({ key: `${k}-${s.id}`, kind, label: `Another ${OFFER_SELLER[kind].name} listing`, url, fromSlug: s.slug })
        continue
      }
      if (!s.is_package) has.add(kind)
      push({ key: `${k}-${s.id}`, kind, label: s.is_package ? packageLabel(s.title) : OFFER_SELLER[kind].name, url, fromSlug: s.slug })
    }
  }
  return out
}
