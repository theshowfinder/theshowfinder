import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  jsonLdScript,
  buildEventSchema,
  earliestOnSale,
  buildBreadcrumbSchema,
  buildItemListSchema,
  buildWebsiteSchema,
  buildOrganizationSchema,
} from './jsonld.ts'
import { SOCIAL_LINKS } from './socialLinks.ts'

describe('jsonLdScript', () => {
  test('serializes an object to JSON', () => {
    assert.equal(jsonLdScript({ a: 1, b: 'x' }), '{"a":1,"b":"x"}')
  })

  test('escapes a closing script tag so content cannot break out of <script>', () => {
    // Only '<' is escaped (to the literal 6-character sequence \u003c) —
    // '>' is left alone, which is enough: a browser's HTML parser looks
    // for a literal '<' to start recognizing '</script>' as a tag.
    const result = jsonLdScript({ name: '</script><script>alert(1)</script>' })
    assert.equal(result.includes('</script>'), false)
    assert.ok(result.includes('\\u003c/script>'))
    assert.ok(result.includes('\\u003cscript>'))
  })
})

describe('buildEventSchema', () => {
  const base = { name: 'Oasis', url: 'https://theshowfinder.com/events/oasis', startDate: '2026-06-01T19:00:00.000Z', status: 'upcoming' as const }

  test('includes required Event fields', () => {
    const schema = buildEventSchema(base)
    assert.equal(schema['@type'], 'Event')
    assert.equal(schema.name, 'Oasis')
    assert.equal(schema.startDate, base.startDate)
  })

  test('event subtype, doors time, support acts and position (21 Dec 2026)', () => {
    const schema = buildEventSchema({ ...base, category: 'concert', doorTime: '2026-06-01T18:00:00.000Z', performers: ['Oasis'], supportActs: ['Cast'],
      venue: { name: 'Heaton Park', address: 'Middleton Rd', city: 'Manchester', postcode: 'M25 2SW' }, geo: { lat: 53.53, lng: -2.25 } }) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    assert.equal(schema['@type'], 'MusicEvent')
    assert.equal(schema.doorTime, '2026-06-01T18:00:00.000Z')
    assert.deepEqual(schema.performer.map((p: { name: string }) => p.name), ['Oasis', 'Cast'])
    assert.equal(schema.location.geo.latitude, 53.53)
    assert.equal(buildEventSchema({ ...base, category: 'comedy' })['@type'], 'ComedyEvent')
    assert.equal(buildEventSchema({ ...base, category: 'family' })['@type'], 'Event')
  })

  test('omits endDate when not provided', () => {
    assert.equal('endDate' in buildEventSchema(base), false)
  })

  test('always carries a description and image, falling back to factual text and the site image', () => {
    const schema = buildEventSchema({ ...base, venue: { name: 'Etihad Stadium', address: 'x', city: 'Manchester', postcode: 'M11' } })
    assert.match(schema.description as string, /^Oasis live at Etihad Stadium, Manchester on /)
    assert.match(schema.description as string, /Find tickets/)
    assert.deepEqual(schema.image, ['https://www.theshowfinder.com/og-image.png'])
  })

  test('a blank description is treated as missing', () => {
    assert.match(buildEventSchema({ ...base, description: '   ' }).description as string, /^Oasis live in the UK/)
  })

  test('offers.validFrom is set from a real on-sale date and omitted when unknown', () => {
    assert.equal(buildEventSchema({ ...base, validFrom: '2026-05-22T09:00:00Z' }).offers.validFrom, '2026-05-22T09:00:00.000Z')
    assert.equal('validFrom' in buildEventSchema(base).offers, false)
    assert.equal('validFrom' in buildEventSchema({ ...base, validFrom: 'not a date' }).offers, false)
  })

  test('earliestOnSale picks the earliest valid date and ignores blanks', () => {
    assert.equal(earliestOnSale(null, '2026-05-22T09:00:00Z', '2026-05-20T09:00:00Z', 'junk'), '2026-05-20T09:00:00.000Z')
    assert.equal(earliestOnSale(null, undefined), null)
  })

  test('includes optional fields when provided', () => {
    const schema = buildEventSchema({ ...base, endDate: '2026-06-01T22:00:00.000Z', description: 'A great show', image: 'https://x.com/img.jpg' })
    assert.equal(schema.endDate, '2026-06-01T22:00:00.000Z')
    assert.equal(schema.description, 'A great show')
    assert.deepEqual(schema.image, ['https://x.com/img.jpg'])
  })

  test('maps cancelled status to EventCancelled', () => {
    assert.equal(buildEventSchema({ ...base, status: 'cancelled' }).eventStatus, 'https://schema.org/EventCancelled')
  })

  test('sold out is still EventScheduled, not EventCancelled', () => {
    assert.equal(buildEventSchema({ ...base, status: 'sold_out' }).eventStatus, 'https://schema.org/EventScheduled')
  })

  test('sold out sets offer availability to SoldOut', () => {
    assert.equal(buildEventSchema({ ...base, status: 'sold_out' }).offers.availability, 'https://schema.org/SoldOut')
  })

  test('uses the real venue as location and organizer when provided', () => {
    const schema = buildEventSchema({ ...base, venue: { name: 'O2 Arena', address: '1 Arena St', city: 'London', postcode: 'SE10' } })
    assert.equal(schema.location.name, 'O2 Arena')
    assert.equal(schema.organizer.name, 'O2 Arena')
  })

  test('falls back to a UK placeholder location and TheShowFinder as organizer with no venue', () => {
    const schema = buildEventSchema(base)
    assert.equal(schema.location.name, 'United Kingdom')
    assert.equal(schema.organizer.name, 'TheShowFinder')
    assert.equal(schema.organizer.url, 'https://www.theshowfinder.com')
  })

  test('includes organizer.url when the venue has a real website on file', () => {
    const schema = buildEventSchema({ ...base, venue: { name: 'O2 Arena', address: '1 Arena St', city: 'London', postcode: 'SE10', website: 'https://www.theo2.co.uk' } })
    assert.equal(schema.organizer.url, 'https://www.theo2.co.uk')
  })

  test('omits organizer.url rather than inventing one when the venue has no website on file', () => {
    const schema = buildEventSchema({ ...base, venue: { name: 'O2 Arena', address: '1 Arena St', city: 'London', postcode: 'SE10', website: null } })
    assert.equal('url' in schema.organizer, false)
  })

  test('never fabricates a price when priceFrom is missing', () => {
    assert.equal('price' in buildEventSchema(base).offers, false)
  })

  test('includes a price when priceFrom is provided', () => {
    assert.equal(buildEventSchema({ ...base, priceFrom: 45 }).offers.price, 45)
  })

  test('includes a genuinely free event\'s price (0), rather than treating 0 as "no data"', () => {
    const schema = buildEventSchema({ ...base, priceFrom: 0 })
    assert.equal('price' in schema.offers, true)
    assert.equal(schema.offers.price, 0)
  })

  test('never reports a negative price — that can only be bad data, not a real one', () => {
    assert.equal('price' in buildEventSchema({ ...base, priceFrom: -5 }).offers, false)
  })

  test('offer URL falls back to the event URL when no offerUrl is given', () => {
    assert.equal(buildEventSchema(base).offers.url, base.url)
  })

  test('performers become an array of PerformingGroup entries', () => {
    const schema = buildEventSchema({ ...base, performers: ['Oasis', 'Cast'] })
    assert.deepEqual(schema.performer, [{ '@type': 'PerformingGroup', name: 'Oasis' }, { '@type': 'PerformingGroup', name: 'Cast' }])
  })
})

describe('buildBreadcrumbSchema', () => {
  test('numbers items by position starting at 1', () => {
    const schema = buildBreadcrumbSchema([{ name: 'Home', url: 'https://x.com' }, { name: 'Events', url: 'https://x.com/events' }])
    assert.equal(schema.itemListElement[0].position, 1)
    assert.equal(schema.itemListElement[1].position, 2)
  })

  test('maps name/url onto a ListItem', () => {
    const schema = buildBreadcrumbSchema([{ name: 'Home', url: 'https://x.com' }])
    assert.equal(schema.itemListElement[0]['@type'], 'ListItem')
    assert.equal(schema.itemListElement[0].item, 'https://x.com')
  })
})

describe('buildItemListSchema', () => {
  test('is a valid ItemList with positioned entries', () => {
    const schema = buildItemListSchema([{ name: 'Story one', url: 'https://a.com/1' }, { name: 'Story two', url: 'https://a.com/2' }])
    assert.equal(schema['@type'], 'ItemList')
    assert.equal(schema.itemListElement[1].position, 2)
    assert.equal(schema.itemListElement[1].name, 'Story two')
  })

  test('an empty list produces an empty itemListElement array', () => {
    assert.deepEqual(buildItemListSchema([]).itemListElement, [])
  })
})

describe('buildWebsiteSchema', () => {
  test('includes a SearchAction target for sitelinks search box', () => {
    const schema = buildWebsiteSchema()
    assert.equal(schema['@type'], 'WebSite')
    assert.ok(schema.potentialAction.target.includes('{search_term_string}'))
  })
})

describe('buildOrganizationSchema', () => {
  test('includes name, url and logo', () => {
    const schema = buildOrganizationSchema()
    assert.equal(schema['@type'], 'Organization')
    assert.equal(schema.name, 'TheShowFinder')
    assert.ok(schema.logo.startsWith('https://'))
  })

  test('includes sameAs with all three social profile URLs, sourced from socialLinks.ts', () => {
    const schema = buildOrganizationSchema()
    assert.deepEqual(schema.sameAs, SOCIAL_LINKS.map((link) => link.href))
    assert.equal(schema.sameAs.length, 3)
  })

  test('sameAs contains the exact Instagram, Facebook and TikTok URLs', () => {
    const schema = buildOrganizationSchema()
    assert.ok(schema.sameAs.includes('https://www.instagram.com/theshow_finder/'))
    assert.ok(schema.sameAs.includes('https://www.facebook.com/profile.php?id=61592305512592'))
    assert.ok(schema.sameAs.includes('https://www.tiktok.com/@theshowfinder'))
  })
})
