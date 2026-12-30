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
  const hall = { name: 'Fixture Hall', address: '1 Arena St', city: 'Derby', postcode: 'DE1 1AA' }
  const base = { name: 'Oasis', url: 'https://www.theshowfinder.com/events/oasis', startDate: '2027-06-01T19:00:00.000Z', status: 'upcoming', tickets: 'in-stock' as const, startTimeKnown: true, venue: hall }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const build = (over: Partial<Parameters<typeof buildEventSchema>[0]> = {}) => buildEventSchema({ ...base, ...over }) as Record<string, any>

  test('a bookable show: scheduled, in stock, at its own page, with the real venue', () => {
    const s = build({ priceFrom: 45, validFrom: '2026-05-22T09:00:00Z' })
    assert.equal(s['@type'], 'Event')
    assert.equal(s.startDate, base.startDate)
    assert.equal(s.eventStatus, 'https://schema.org/EventScheduled')
    assert.deepEqual(s.location, { '@type': 'Place', name: 'Fixture Hall', address: { '@type': 'PostalAddress', streetAddress: '1 Arena St', addressLocality: 'Derby', postalCode: 'DE1 1AA', addressCountry: 'GB' } })
    assert.deepEqual(s.offers, { '@type': 'Offer', url: base.url, priceCurrency: 'GBP', availability: 'https://schema.org/InStock', price: 45, validFrom: '2026-05-22T09:00:00.000Z' })
  })

  for (const [status, schemaStatus, words] of [['cancelled', 'EventCancelled', /has been cancelled/], ['postponed', 'EventPostponed', /has been postponed/]] as const)
    test(`${status}: says so, and offers nothing to buy even if sellers still list it`, () => {
      const s = build({ status, priceFrom: 45, validFrom: '2026-05-22T09:00:00Z' })
      assert.equal(s.eventStatus, `https://schema.org/${schemaStatus}`)
      assert.equal('offers' in s, false)
      assert.match(s.description, words)
      assert.doesNotMatch(s.description, /Find tickets/)
    })

  test('sold out: still scheduled; the offer says SoldOut where a seller lists it, and there is none where nobody does', () => {
    const listed = build({ status: 'sold_out', tickets: 'listed' }), nobody = build({ status: 'sold_out', tickets: 'none', priceFrom: 20 })
    for (const s of [listed, nobody]) assert.equal(s.eventStatus, 'https://schema.org/EventScheduled')
    assert.equal(listed.offers.availability, 'https://schema.org/SoldOut')
    assert.equal('offers' in nobody, false)
  })

  test('a seller lists it but nothing says tickets are left: an offer that makes no claim about availability', () => {
    assert.deepEqual(build({ tickets: 'listed', priceFrom: 45 }).offers, { '@type': 'Offer', url: base.url, priceCurrency: 'GBP', price: 45 })
  })

  test('nobody sells it: no offer. Sale not open yet: the date it opens, not "in stock"', () => {
    assert.equal('offers' in build({ tickets: 'none', priceFrom: 20 }), false)
    const later = build({ tickets: 'listed', validFrom: '2027-02-01T10:00:00Z' }).offers
    assert.equal(later.validFrom, '2027-02-01T10:00:00.000Z')
    assert.equal('availability' in later, false)
  })

  test('free entry with nothing to book: marked free, no offer; a free ticket keeps its price of 0', () => {
    const s = build({ freeEntry: true, priceFrom: 0, tickets: 'none' })
    assert.equal(s.isAccessibleForFree, true)
    assert.equal('offers' in s, false)
    assert.equal(build({ priceFrom: 0 }).offers.price, 0)
  })

  test('price and sale date are never invented', () => {
    assert.equal('price' in build().offers, false)
    assert.equal('price' in build({ priceFrom: -5 }).offers, false)
    assert.equal('validFrom' in build().offers, false)
    assert.equal('validFrom' in build({ validFrom: 'not a date' }).offers, false)
    assert.equal(earliestOnSale(null, '2026-05-22T09:00:00Z', '2026-05-20T09:00:00Z', 'junk'), '2026-05-20T09:00:00.000Z')
    assert.equal(earliestOnSale(null, undefined), null)
  })

  test('the organiser is named only when known; the venue does not stand in', () => {
    assert.equal('organizer' in build({ venue: { ...hall, website: 'https://hall.example' } }), false)
    assert.equal('organizer' in build({ organizer: { name: '  ' } }), false)
    assert.deepEqual(build({ organizer: { name: 'Live Nation' } }).organizer, { '@type': 'Organization', name: 'Live Nation' })
    assert.equal(build({ organizer: { name: 'Us', url: 'https://us.example' } }).organizer.url, 'https://us.example')
  })

  test('no venue or no real date: no markup at all, rather than a stand-in', () => {
    assert.equal(buildEventSchema({ ...base, venue: null }), null)
    assert.equal(buildEventSchema({ ...base, venue: { ...hall, name: ' ' } }), null)
    assert.equal(buildEventSchema({ ...base, startDate: 'soon' }), null)
  })

  test('address: blank parts, and a venue name stored as the street, are left out', () => {
    assert.deepEqual(build({ venue: { ...hall, address: 'Fixture Hall', postcode: '' } }).location.address, { '@type': 'PostalAddress', addressLocality: 'Derby', addressCountry: 'GB' })
    assert.equal('streetAddress' in build({ venue: { ...hall, address: 'Fixture Hall, Ilkeston', city: 'Ilkeston' } }).location.address, false)
  })

  test('times: unknown or package times give the date only, in UK time; doors and end must make sense', () => {
    assert.equal(build({ startDate: '2027-06-01T23:00:00.000Z' }).startDate, '2027-06-02', 'midnight in London means no time is known')
    assert.equal(build({ startDate: '2027-06-01T12:00:00.000Z', startTimeKnown: false }).startDate, '2027-06-01')
    // Two Door Cinema Club, AO Arena, 27 Jan 2027: the listed 18:00 is when the doors open.
    const six = '2027-01-27T18:00:00.000Z'
    const listed = build({ startDate: six, startTimeKnown: false, endDate: '2027-01-27T23:00:00.000Z' })
    assert.equal(listed.startDate, '2027-01-27'); assert.equal(listed.endDate, '2027-01-27'); assert.equal('doorTime' in listed, false)
    const doors = build({ startDate: six, startTimeKnown: false, doorTime: six })
    assert.equal(doors.startDate, '2027-01-27'); assert.equal(doors.doorTime, six)
    assert.equal(build({ startDate: '2027-06-01T23:30:00.000Z', startTimeKnown: false }).startDate, '2027-06-02', 'the UK day')
    assert.equal(build({ doorTime: '2027-06-01T18:00:00.000Z' }).doorTime, '2027-06-01T18:00:00.000Z')
    assert.equal('doorTime' in build({ doorTime: '2027-06-01T20:00:00.000Z' }), false)
    assert.equal(build({ endDate: '2027-06-01T22:00:00.000Z' }).endDate, '2027-06-01T22:00:00.000Z')
    assert.equal(build({ endDate: '2027-06-05T23:00:00.000Z' }).endDate, '2027-06-06')
    for (const endDate of [undefined, '2027-05-01T00:00:00Z', 'junk']) assert.equal('endDate' in build({ endDate }), false)
  })

  test('event subtype, support acts and position', () => {
    const s = build({ category: 'concert', performers: ['Oasis'], supportActs: ['Cast', 'Oasis'], geo: { lat: 53.53, lng: -2.25 } })
    assert.equal(s['@type'], 'MusicEvent')
    assert.deepEqual(s.performer, [{ '@type': 'PerformingGroup', name: 'Oasis' }, { '@type': 'PerformingGroup', name: 'Cast' }])
    assert.equal(s.location.geo.latitude, 53.53)
    assert.equal(build({ category: 'comedy' })['@type'], 'ComedyEvent')
  })

  test('always a description and an image: factual text and the site image when there is none', () => {
    const s = build({ description: '   ' })
    assert.match(s.description, /^Oasis live at Fixture Hall, Derby on Tuesday, 1 June 2027\. Find tickets/)
    assert.deepEqual(s.image, ['https://www.theshowfinder.com/og-image.png'])
    assert.equal(build({ description: 'A great show' }).description, 'A great show')
    assert.deepEqual(build({ image: 'https://x.com/img.jpg' }).image, ['https://x.com/img.jpg'])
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
