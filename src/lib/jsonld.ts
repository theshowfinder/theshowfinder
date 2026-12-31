// Shared Schema.org JSON-LD helpers. Server-rendered <script type="application/ld+json">
// tags — no client JS needed. `</` is escaped so a title/description containing a
// closing script tag can't break out of the <script> element.
import { isOffStatus, listingState } from './listingState.ts'
import { SOCIAL_LINKS } from './socialLinks.ts'

export function jsonLdScript(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, '\\u003c')
}

const BASE_URL = 'https://www.theshowfinder.com'

interface EventSchemaInput {
  name: string
  url: string
  startDate: string        // ISO
  endDate?: string | null
  description?: string | null
  image?: string | null
  status: 'upcoming' | 'on_sale' | 'sold_out' | 'cancelled' | 'postponed' | string
  venue?: { name: string; address: string; city: string; postcode: string; website?: string | null } | null
  priceFrom?: number | null
  priceCurrency?: string
  offerUrl?: string | null
  /**
   * Where tickets can be had: 'in-stock' (we know some are left: our own tickets, counted), 'listed' (a seller has a page
   * for the show, which doesn't say whether any are left) or 'none'. Required, so no page can claim tickets by leaving it out.
   */
  tickets: 'in-stock' | 'listed' | 'none'
  /** Free, nothing to book: just turn up. */
  freeEntry?: boolean
  /** Whether startDate's time is known to be the show's start (timeTruth.ts 'start'). If not, only the date is given: a
   *  seller's single time is often when doors open. Required, for the same reason. */
  startTimeKnown: boolean
  performers?: string[]
  /** When tickets went (or go) on sale: the ISO start of the earliest public sale we know. Omitted when unknown. */
  validFrom?: string | null
  /** Who put the event on, when we know it (the organiser who listed it, or the promoter the seller names). */
  organizer?: { name: string; url?: string | null } | null
  /** Our category: picks the schema.org Event subtype (MusicEvent, ComedyEvent, TheaterEvent, SportsEvent...). */
  category?: string | null
  /** Doors time, ISO, only when the listing gives it. */
  doorTime?: string | null
  /** Support acts the listing names: added as performers after the headliners. */
  supportActs?: string[] | null
  /** The venue's position, when we hold it. */
  geo?: { lat: number | null | undefined; lng: number | null | undefined } | null
}

/** schema.org Event subtype for our category (21 Dec 2026). Plain Event when nothing fits. */
export function eventSchemaType(category: string | null | undefined): string {
  switch (category) {
    case 'concert': case 'festival': case 'club': case 'nightlife': return 'MusicEvent'
    case 'comedy': return 'ComedyEvent'
    case 'theatre': return 'TheaterEvent'
    case 'sports': return 'SportsEvent'
    default: return 'Event'
  }
}

/** Site-wide share image, used only when an event has no picture of its own. */
export const SITE_IMAGE_URL = `${BASE_URL}/og-image.png`

/** Schema.org needs an absolute image URL: unwrap our image proxy and prefix site-relative paths. */
function absoluteImage(url: string | null | undefined): string {
  if (!url) return SITE_IMAGE_URL
  if (url.startsWith('/_next/image?')) {
    const raw = new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('url')
    if (raw) return raw.startsWith('/') ? `${BASE_URL}${raw}` : raw
  }
  return url.startsWith('/') ? `${BASE_URL}${url}` : url
}

/** "Saturday 6 February 2027", UK time. Empty string for an unparseable date. */
function longUkDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

/**
 * A plain, factual description for an event that has none of its own, so the
 * Event markup always carries one. Only uses facts we hold (title, venue,
 * city, date); no marketing claims and no prices.
 */
export function fallbackEventDescription(input: { name: string; startDate: string; venueName?: string | null; city?: string | null; status?: string }): string {
  const when = longUkDate(input.startDate)
  const where = [input.venueName, input.city].filter((v, i, a): v is string => !!v && a.indexOf(v) === i).join(', ')
  const parts = [`${input.name}${where ? ` live at ${where}` : ' live in the UK'}${when ? ` on ${when}` : ''}.`]
  parts.push(input.status === 'cancelled' ? 'This event has been cancelled.' : input.status === 'postponed' ? 'This event has been postponed.' : 'Find tickets from official sellers on TheShowFinder.')
  return parts.join(' ')
}

/** Normalise a possible date to ISO, or null when missing or invalid. */
function isoOrNull(v: string | null | undefined): string | null {
  if (!v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/** The earliest known moment tickets became available, from presale / public on-sale / on-sale fields. */
export function earliestOnSale(...dates: (string | null | undefined)[]): string | null {
  const valid = dates.map(isoOrNull).filter((v): v is string => v !== null)
  return valid.length ? valid.sort()[0] : null
}

const EVENT_STATUS_MAP: Record<string, string> = {
  cancelled: 'https://schema.org/EventCancelled',
  postponed: 'https://schema.org/EventPostponed',
  sold_out:  'https://schema.org/EventScheduled', // sold out ≠ cancelled — event is still happening
}

// schema.org date for an event start: a plain "2026-10-24" when the time is not known (midnight
// London, the site-wide rule), otherwise the full ISO time. Google accepts a date-only startDate.
export function schemaStartDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
  if (hm !== '00:00' && hm !== '24:00') return iso
  return londonDate(d)
}

function londonDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

const text = (v: string | null | undefined): string | null => v?.trim() || null

/** The venue as a schema.org Place, with only the address parts we really hold. */
function buildPlace(venue: NonNullable<EventSchemaInput['venue']>, geo: EventSchemaInput['geo']) {
  const street = text(venue.address), name = venue.name.trim()
  // Some venues are stored with their own name (and town) where the street should be: that is not an address.
  const isStreet = street && street.toLowerCase() !== name.toLowerCase() && !street.toLowerCase().startsWith(`${name.toLowerCase()}, `)
  return {
    '@type': 'Place',
    name,
    address: {
      '@type': 'PostalAddress',
      ...(isStreet ? { streetAddress: street } : {}),
      ...(text(venue.city) ? { addressLocality: text(venue.city) } : {}),
      ...(text(venue.postcode) ? { postalCode: text(venue.postcode) } : {}),
      addressCountry: 'GB',
    },
    ...(geo?.lat != null && geo?.lng != null ? { geo: { '@type': 'GeoCoordinates', latitude: geo.lat, longitude: geo.lng } } : {}),
  }
}

/**
 * Event markup, holding only facts we have (reworked 29 Dec 2026). Null when the show has no venue or no real date: Google
 * needs both, and a stand-in ("United Kingdom") would be untrue.
 *  - A cancelled or postponed show says so, and carries no offer.
 *  - An offer appears only when there is somewhere to buy, sold out or not. It says "in stock" only when we know that,
 *    "sold out" when the show is, and otherwise nothing. Never a price or a sale date we don't hold.
 *  - A time is given only when it is known to be the start; otherwise the date alone, as Google asks.
 *  - The organiser is left out when unknown. The venue used to stand in for it, which we don't know to be true.
 */
export function buildEventSchema(input: EventSchemaInput) {
  const start = new Date(input.startDate)
  // No longer listed by anyone: neither "scheduled" nor "cancelled" is known, so say neither.
  if (listingState({ status: input.status }) === 'unlisted') return null
  if (!input.venue?.name?.trim() || Number.isNaN(start.getTime())) return null
  const startDate = input.startTimeKnown ? schemaStartDate(input.startDate) : londonDate(start)
  const end = isoOrNull(input.endDate), doors = isoOrNull(input.doorTime)
  const off = isOffStatus(input.status)
  const soldOut = input.status === 'sold_out'
  const performers = [...new Set([...(input.performers ?? []), ...(input.supportActs ?? [])].map(n => n.trim()).filter(Boolean))]
  const organizer = text(input.organizer?.name)
  return {
    '@context':    'https://schema.org',
    '@type':       eventSchemaType(input.category),
    name:          input.name,
    ...(doors && (Date.parse(doors) < start.getTime() || (!input.startTimeKnown && Date.parse(doors) === start.getTime())) ? { doorTime: doors } : {}),
    url:           input.url,
    startDate,
    ...(end && Date.parse(end) > start.getTime() ? { endDate: input.startTimeKnown ? schemaStartDate(input.endDate!) : londonDate(new Date(end)) } : {}),
    description:   input.description?.trim()
      ? input.description.trim()
      : fallbackEventDescription({ name: input.name, startDate: input.startDate, venueName: input.venue.name, city: input.venue.city, status: input.status }),
    image:         [absoluteImage(input.image)],
    eventStatus:   EVENT_STATUS_MAP[input.status] ?? 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location:      buildPlace(input.venue, input.geo),
    ...(organizer ? { organizer: { '@type': 'Organization', name: organizer, ...(input.organizer?.url ? { url: input.organizer.url } : {}) } } : {}),
    ...(performers.length ? { performer: performers.map(name => ({ '@type': 'PerformingGroup', name })) } : {}),
    ...(input.freeEntry && !off ? { isAccessibleForFree: true } : {}),
    ...(!off && !input.freeEntry && input.tickets !== 'none' ? {
      offers: {
        '@type':       'Offer',
        url:           input.offerUrl ?? input.url,
        priceCurrency: input.priceCurrency || 'GBP',
        ...(soldOut ? { availability: 'https://schema.org/SoldOut' } : input.tickets === 'in-stock' ? { availability: 'https://schema.org/InStock' } : {}),
        // 0 is a real price (a free ticket); a missing one is left out; a negative one can only be bad data.
        ...(input.priceFrom != null && input.priceFrom >= 0 ? { price: input.priceFrom } : {}),
        ...(isoOrNull(input.validFrom) ? { validFrom: isoOrNull(input.validFrom) } : {}),
      },
    } : {}),
  }
}

export function buildBreadcrumbSchema(items: { name: string; url: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type':    'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type':   'ListItem',
      position:  i + 1,
      name:      item.name,
      item:      item.url,
    })),
  }
}

export function buildItemListSchema(items: { name: string; url: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type':    'ItemList',
    itemListElement: items.map((item, i) => ({
      '@type':   'ListItem',
      position:  i + 1,
      name:      item.name,
      url:       item.url,
    })),
  }
}

export function buildWebsiteSchema() {
  return {
    '@context': 'https://schema.org',
    '@type':    'WebSite',
    name:       'TheShowFinder',
    url:        BASE_URL,
    potentialAction: {
      '@type':     'SearchAction',
      target:      `${BASE_URL}/events?search={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  }
}

// `sameAs` lists TheShowFinder's official social profile URLs — the
// standard Schema.org way to link an Organization to its verified
// social accounts (feeds Google's knowledge-panel/entity understanding).
// Sourced from socialLinks.ts so the three URLs live in exactly one
// place, matching the footer's "Follow TheShowFinder" links.
export function buildOrganizationSchema() {
  return {
    '@context': 'https://schema.org',
    '@type':    'Organization',
    name:       'TheShowFinder',
    url:        BASE_URL,
    logo:       `${BASE_URL}/og-image.png`,
    sameAs:     SOCIAL_LINKS.map((link) => link.href),
  }
}

/** NewsArticle for our own news stories (/news/<slug>). */
export function buildNewsArticleSchema(input: {
  headline: string
  description: string
  url: string
  image: string | null
  datePublished: string
  dateModified: string
  about?: string | null
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: input.headline.slice(0, 110),
    description: input.description,
    mainEntityOfPage: { '@type': 'WebPage', '@id': input.url },
    url: input.url,
    image: [absoluteImage(input.image)],
    datePublished: input.datePublished,
    dateModified: input.dateModified,
    author: { '@type': 'Organization', name: 'TheShowFinder', url: BASE_URL },
    publisher: { '@type': 'Organization', name: 'TheShowFinder', url: BASE_URL, logo: { '@type': 'ImageObject', url: SITE_IMAGE_URL } },
    ...(input.about ? { about: { '@type': 'PerformingGroup', name: input.about } } : {}),
  }
}
