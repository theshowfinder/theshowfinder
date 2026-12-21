// Shared Schema.org JSON-LD helpers. Server-rendered <script type="application/ld+json">
// tags — no client JS needed. `</` is escaped so a title/description containing a
// closing script tag can't break out of the <script> element.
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
  status: 'upcoming' | 'on_sale' | 'sold_out' | 'cancelled' | string
  venue?: { name: string; address: string; city: string; postcode: string; website?: string | null } | null
  priceFrom?: number | null
  priceCurrency?: string
  offerUrl?: string | null
  performers?: string[]
  /** When tickets went (or go) on sale: the ISO start of the earliest public sale we know. Omitted when unknown. */
  validFrom?: string | null
  /** Who put the event on, when we know it (events listed by their organiser). Otherwise the venue stands in. */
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
export function fallbackEventDescription(input: { name: string; startDate: string; venueName?: string | null; city?: string | null }): string {
  const when = longUkDate(input.startDate)
  const where = [input.venueName, input.city].filter((v, i, a): v is string => !!v && a.indexOf(v) === i).join(', ')
  const parts = [`${input.name}${where ? ` live at ${where}` : ' live in the UK'}${when ? ` on ${when}` : ''}.`]
  parts.push('Find tickets from official sellers on TheShowFinder.')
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
  sold_out:  'https://schema.org/EventScheduled', // sold out ≠ cancelled — event is still happening
}

// schema.org date for an event start: a plain "2026-10-24" when the time is not known (midnight
// London, the site-wide rule), otherwise the full ISO time. Google accepts a date-only startDate.
export function schemaStartDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
  if (hm !== '00:00' && hm !== '24:00') return iso
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

export function buildEventSchema(input: EventSchemaInput) {
  return {
    '@context':    'https://schema.org',
    '@type':       eventSchemaType(input.category),
    name:          input.name,
    ...(isoOrNull(input.doorTime) ? { doorTime: isoOrNull(input.doorTime) } : {}),
    url:           input.url,
    startDate:     schemaStartDate(input.startDate),
    ...(input.endDate ? { endDate: input.endDate } : {}),
    description:   input.description?.trim()
      ? input.description.trim()
      : fallbackEventDescription({ name: input.name, startDate: input.startDate, venueName: input.venue?.name, city: input.venue?.city }),
    image:         [absoluteImage(input.image)],
    eventStatus:   EVENT_STATUS_MAP[input.status] ?? 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: input.venue
      ? {
          '@type': 'Place',
          name:    input.venue.name,
          address: {
            '@type':          'PostalAddress',
            streetAddress:    input.venue.address,
            addressLocality:  input.venue.city,
            postalCode:       input.venue.postcode,
            addressCountry:   'GB',
          },
          ...(input.geo?.lat != null && input.geo?.lng != null ? { geo: { '@type': 'GeoCoordinates', latitude: input.geo.lat, longitude: input.geo.lng } } : {}),
        }
      : {
          '@type': 'Place',
          name:    'United Kingdom',
          address: { '@type': 'PostalAddress', addressCountry: 'GB' },
        },
    // The venue is the best available proxy for "organizer" — Ticketmaster's
    // feed doesn't supply a promoter/production-company name, and the venue
    // is genuinely the party that booked and is hosting the show. Falls back
    // to TheShowFinder itself only on the rare event with no venue at all.
    // `url` is only added when the venues table actually has a website for
    // that venue (a real, looked-up fact) — never invented or filled with a
    // placeholder when it's missing, which is still the common case today.
    organizer: input.organizer
      ? { '@type': 'Organization', name: input.organizer.name, ...(input.organizer.url ? { url: input.organizer.url } : {}) }
      : input.venue
      ? {
          '@type': 'Organization',
          name:    input.venue.name,
          ...(input.venue.website ? { url: input.venue.website } : {}),
        }
      : { '@type': 'Organization', name: 'TheShowFinder', url: BASE_URL },
    ...((input.performers?.length || input.supportActs?.length)
      ? { performer: [...new Set([...(input.performers ?? []), ...(input.supportActs ?? [])])].map(name => ({ '@type': 'PerformingGroup', name })) }
      : {}),
    // offers is always present — every event page has a ticket URL to point
    // to (the real tickets_url, or the event page itself as a fallback) and
    // this site is UK-only so priceCurrency is always correctly 'GBP'. Only
    // `price` is conditional: Ticketmaster's UK feed supplies almost no
    // price_from data (and when it does, it's the real lowest listed price
    // — exactly what Google's Event guidance wants for this field), and a
    // missing number is honest where a guessed one would not be — never
    // fabricate a price. Checked against `null`/`undefined` rather than
    // truthiness so a genuinely free event (priceFrom === 0) still reports
    // its real price instead of being silently treated as "unknown" and
    // dropped. Also guards out a negative value, which would only ever be
    // bad data, never a real price.
    offers: {
      '@type':      'Offer',
      url:           input.offerUrl ?? input.url,
      priceCurrency: input.priceCurrency ?? 'GBP',
      availability:  input.status === 'sold_out'
        ? 'https://schema.org/SoldOut'
        : 'https://schema.org/InStock',
      ...(input.priceFrom != null && input.priceFrom >= 0 ? { price: input.priceFrom } : {}),
      // validFrom is when tickets go on sale. Only ever a date we hold; never invented.
      ...(isoOrNull(input.validFrom) ? { validFrom: isoOrNull(input.validFrom) } : {}),
    },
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
