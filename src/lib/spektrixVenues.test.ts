import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SPEKTRIX_VENUES, alreadyListed, categoryFor, cleanShowName, instanceStartUtc, pageForShow, planShow } from './spektrixVenues.ts'

const cfg = SPEKTRIX_VENUES[0]
const pages = ['https://derbytheatre.co.uk/event/the-railway-children/', 'https://derbytheatre.co.uk/event/bouncers/', 'https://derbytheatre.co.uk/event/count-arthur-strong-in-and-its-goodnight-from-me/']
const now = Date.parse('2026-12-24T10:00:00Z')

test('show names lose the year tag and find the theatre\'s own page', () => {
  assert.equal(cleanShowName('The Railway Children [2026]'), 'The Railway Children')
  assert.equal(cleanShowName('Candide [2027] UoD Theatre Arts Students'), 'Candide')
  assert.equal(pageForShow('The Railway Children [2026]', pages, cfg.sitePagePrefix), 'https://derbytheatre.co.uk/event/the-railway-children/')
  assert.equal(pageForShow('Count Arthur Strong in ‘And It’s Goodnight From Me!’ [2027]', pages, cfg.sitePagePrefix), 'https://derbytheatre.co.uk/event/count-arthur-strong-in-and-its-goodnight-from-me/')
  assert.equal(pageForShow('Unknown Show [2027]', pages, cfg.sitePagePrefix), null)
  const dt = ['the-owl-and-the-pussycat', 'deepest-fears-ghost-stories', 'snake-in-the-grass', 'short-audio-play-snake-oil-free-to-listen-online', 'michael-akadiri-dont-call-me-uncle', 'count-arthur-strong', 'count-arthur-strong-and-its-goodnight-from-me', 'layton-williams-live', 'mark-steel-what-the-fk-is-going-on', 'the-hannah-hand-dance-company-presents-dancing-in-the-usa', 'sister-radio'].map(s => `https://derbytheatre.co.uk/event/${s}/`)
  const page = (n: string) => pageForShow(n, dt, cfg.sitePagePrefix)?.split('/event/')[1]
  assert.equal(page('The Owl & The Pussycat [2026]'), 'the-owl-and-the-pussycat/')
  assert.equal(page('Deepest Fears: Ghost Stories presented by The Book of Darkness & Light [2027]'), 'deepest-fears-ghost-stories/')
  assert.equal(page('Snake in the Grass by Alan Ayckbourn [2027]'), 'snake-in-the-grass/')
  assert.equal(page("Don't Call Me Uncle! [2027]"), 'michael-akadiri-dont-call-me-uncle/')
  assert.equal(page('Count Arthur Strong in ‘And It’s Goodnight From Me!’ [2027]'), 'count-arthur-strong-and-its-goodnight-from-me/')
  assert.equal(page('Layton Live [2027]'), 'layton-williams-live/')
  assert.equal(page('Mark Steel: What the F**k is Going On? [2027]'), 'mark-steel-what-the-fk-is-going-on/')
  assert.equal(page('The Hannah Hand Dance Company presents Dressed to Impress [2027]'), undefined, 'a different show by the same company')
  assert.equal(page('Sister Act the Musical. A GCMT Production [2027]'), undefined)
})

test('one row per future performance, keyed by the show page and instance id; cancelled and past ones skipped', () => {
  const plan = planShow(cfg, { id: 'E1', name: 'The Railway Children [2026]', attribute_ThirdPartyListings: true, attribute_EventType: 'Derby Theatre Production' }, [
    { id: 'I0', start: '2026-12-20T19:15:00' },
    { id: 'I1', start: '2026-12-24T14:30:00' },
    { id: 'I2', start: '2026-12-27T14:30:00' },
    { id: 'I3', start: '2026-12-27T19:15:00' },
    { id: 'I4', start: '2026-12-29T14:30:00', cancelled: true },
  ], pages, now)
  assert.equal(plan.reason, undefined)
  assert.deepEqual(plan.performances.map(p => [p.startUtc, p.sourceUrl]), [
    ['2026-12-24T14:30:00.000Z', 'https://derbytheatre.co.uk/event/the-railway-children/#I1'],
    ['2026-12-27T14:30:00.000Z', 'https://derbytheatre.co.uk/event/the-railway-children/#I2'],
    ['2026-12-27T19:15:00.000Z', 'https://derbytheatre.co.uk/event/the-railway-children/#I3'],
  ])
  assert.ok(plan.performances.every(p => p.title === 'The Railway Children' && p.category === 'theatre'))
})

test('shows the theatre has not marked for third-party listing are skipped and reported', () => {
  const plan = planShow(cfg, { id: 'E2', name: 'Bouncers [2027]', attribute_ThirdPartyListings: false }, [{ id: 'X', start: '2027-02-01T19:30:00' }], pages, now)
  assert.equal(plan.reason, 'no third-party listing permission')
  assert.equal(plan.performances.length, 0)
})

test('summer-time starts convert correctly; startUtc wins when given', () => {
  assert.equal(instanceStartUtc({ id: 'a', start: '2027-06-10T19:30:00' }), '2027-06-10T18:30:00.000Z')
  assert.equal(instanceStartUtc({ id: 'b', start: '2027-06-10T19:30:00', startUtc: '2027-06-10T18:30:00' }), '2027-06-10T18:30:00.000Z')
})

test('a performance a ticket seller already lists is not added twice; categories', () => {
  assert.ok(alreadyListed('2027-02-25T20:00:00.000Z', [{ start_date: '2027-02-25T20:05:00+00:00', source: null }], 'derby_theatre'))
  assert.ok(!alreadyListed('2027-02-25T20:00:00.000Z', [{ start_date: '2027-02-25T14:30:00+00:00', source: null }], 'derby_theatre'))
  assert.ok(!alreadyListed('2027-02-25T20:00:00.000Z', [{ start_date: '2027-02-25T20:00:00+00:00', source: 'derby_theatre' }], 'derby_theatre'))
  assert.equal(categoryFor('Comedian'), 'comedy')
  assert.equal(categoryFor('Family 5+'), 'family')
  assert.equal(categoryFor('Musical'), 'theatre')
})

test('streams, access tours, rehearsals and booking add-ons are never listed as shows', () => {
  const np = SPEKTRIX_VENUES.find(v => v.client === 'nottinghamplayhouse')!
  const pg = ['https://nottinghamplayhouse.co.uk/events/aladdin/']
  for (const n of ['Aladdin - On Demand', 'Touch Tour: Aladdin', 'Aladdin Open Rehearsal ', 'Aladdin Set Tour & On Stage Talk', 'Aladdin - On Demand for Schools & Groups']) {
    assert.equal(planShow(np, { id: 'x', name: n }, [{ id: 'i', start: '2027-01-05T19:00:00' }], pg, now).reason, 'not a show (stream, tour, add-on)', n)
  }
  const ok = planShow(np, { id: 'a', name: 'Aladdin' }, [{ id: 'i1', start: '2027-01-05T19:00:00' }], pg, now)
  assert.equal(ok.performances[0]?.sourceUrl, 'https://nottinghamplayhouse.co.uk/events/aladdin/#i1', 'no flag at this theatre: main show listed')
})

test('page matching: possessives, plurals, opening-word pages and the newer of two same-named pages', () => {
  const np = SPEKTRIX_VENUES.find(v => v.client === 'nottinghamplayhouse')!
  const pg = ['count-arthur-strong', 'count-arthur-strong-24', 'count-arthur-strongs-and-its-goodnight-from-me', 'julian-clary', 'julian-clary-2', 'faith', 'dire-street', 'the-greatest-hits-of-motown', 'faith-healer'].map(s => `${np.sitePagePrefix}${s}/`)
  const page = (n: string) => pageForShow(n, pg, np.sitePagePrefix)?.slice(np.sitePagePrefix.length)
  assert.equal(page("Count Arthur Strong: And It's Goodnight From Me!"), 'count-arthur-strongs-and-its-goodnight-from-me/')
  assert.equal(page('Julian Clary: Fully Dilated'), 'julian-clary-2/')
  assert.equal(page('Faith: The George Michael Legacy'), 'faith/')
  assert.equal(page('Dire Streets'), 'dire-street/')
  assert.equal(page('Motown: How Sweet It Is'), undefined)
})

test('Siegfried\'s Derby Theatre cases: two same-day performances stay separate; a run that opened stays until its last date', () => {
  const pg = ['https://derbytheatre.co.uk/event/space-explorers/', 'https://derbytheatre.co.uk/event/the-owl-and-the-pussycat/']
  const space = planShow(cfg, { id: 'S', name: 'The Space Explorers Academy [2027]', attribute_ThirdPartyListings: true, attribute_EventType: 'Family 5+' },
    [{ id: '859415AV', start: '2027-01-22T11:00:00' }, { id: '857616AT', start: '2027-01-22T17:00:00' }], pg, now)
  assert.deepEqual(space.performances.map(p => [p.startUtc, p.sourceUrl]), [
    ['2027-01-22T11:00:00.000Z', 'https://derbytheatre.co.uk/event/space-explorers/#859415AV'],
    ['2027-01-22T17:00:00.000Z', 'https://derbytheatre.co.uk/event/space-explorers/#857616AT'],
  ])
  assert.equal(space.performances[0].category, 'family')
  const again = planShow(cfg, { id: 'S', name: 'The Space Explorers Academy [2027]', attribute_ThirdPartyListings: true, attribute_EventType: 'Family 5+' },
    [{ id: '859415AV', start: '2027-01-22T11:00:00' }, { id: '857616AT', start: '2027-01-22T17:00:00' }], pg, now)
  assert.deepEqual(again.performances.map(p => p.sourceUrl), space.performances.map(p => p.sourceUrl), 'a repeat import gives the same keys, so rows update, never merge')
  const owl = planShow(cfg, { id: 'O', name: 'The Owl & The Pussycat [2026]', attribute_ThirdPartyListings: true, attribute_EventType: 'Family under 5s' },
    [{ id: 'a', start: '2026-12-13T10:30:00' }, { id: 'b', start: '2026-12-27T10:30:00' }, { id: 'c', start: '2027-01-09T13:30:00' }], pg, now)
  assert.deepEqual(owl.performances.map(p => p.startUtc.slice(0, 10)), ['2026-12-27', '2027-01-09'], 'listed from today until the final performance')
})

test('Nottingham Playhouse: bar packages, workshops, classes and clubs are not shows; artform sets the category', () => {
  const np = SPEKTRIX_VENUES.find(v => v.client === 'nottinghamplayhouse')!
  const pg = ['https://nottinghamplayhouse.co.uk/events/aladdin/', 'https://nottinghamplayhouse.co.uk/events/rhys-james-chop-logic/']
  const inst = [{ id: 'i', start: '2027-01-05T19:00:00' }]
  for (const n of ['VIP Lounge Experience 2026-27', 'Lounge Experience', 'Nottingham Playhouse Business Club May 2027', 'Senior Young Company (Mondays)', 'Nottingham Playhouse Choir', 'Writers Room', 'Punch 2027 Curtain Raiser', 'Al Murray Meet & Greet', 'Dedicate a Seat', 'Down on the Farm: Multi-Sensory Workshop', 'Playhouse Performers Ensemble'])
    assert.equal(planShow(np, { id: 'x', name: n }, inst, pg, now).reason, 'not a show (stream, tour, add-on)', n)
  assert.equal(planShow(np, { id: 'w', name: 'Making It Up', attribute_FirstTierArtform: 'Workshops' }, inst, pg, now).reason, 'not a show (stream, tour, add-on)')
  const comedy = planShow(np, { id: 'c', name: 'Rhys James: Chop Logic', attribute_FirstTierArtform: 'General Entertainment', attribute_SecondTierArtform: 'Comedy & Comedians' }, inst, pg, now)
  assert.equal(comedy.performances[0]?.category, 'comedy')
  assert.equal(categoryFor('Children/Family'), 'family')
  assert.equal(categoryFor('Rock & Pop/Hip hop / Music'), 'concert')
})

test('HOME Manchester: theatre performances only, one row per performance with its own booking page, schools left out', () => {
  const home = SPEKTRIX_VENUES.find(c => c.client === 'home')!
  const now = Date.parse('2026-12-27T12:00:00Z')
  const sorcerer = { id: '612001ADQ', name: "The Sorcerer's Apprentice", attribute_ShowType: 'Theatre', attribute_IlluminateEventType: 'Performance', attribute_IlluminateSubDiscipline: 'Musical Theatre' }
  const inst = [
    { id: '1757203ABCD', start: '2026-12-29T14:00:00', startUtc: '2026-12-29T14:00:00' },
    { id: '1757204ABCD', start: '2026-12-29T19:00:00', startUtc: '2026-12-29T19:00:00' },
    { id: '1757205ABCD', start: '2026-12-30T10:30:00', startUtc: '2026-12-30T10:30:00', attribute_SchoolsPerformance: true },
    { id: '1756000ABCD', start: '2026-12-20T19:00:00', startUtc: '2026-12-20T19:00:00' },
  ]
  const plan = planShow(home, sorcerer, inst, [], now)
  assert.equal(plan.reason, undefined)
  assert.deepEqual(plan.performances.map(p => [p.startUtc, p.sourceUrl]), [
    ['2026-12-29T14:00:00.000Z', 'https://tickets.homemcr.org/home/website/ChooseSeats.aspx?EventInstanceId=1757203&resize=true'],
    ['2026-12-29T19:00:00.000Z', 'https://tickets.homemcr.org/home/website/ChooseSeats.aspx?EventInstanceId=1757204&resize=true'],
  ])
  assert.equal(plan.performances[0].category, 'theatre')
  const sam = planShow(home, { id: 'x', name: 'Fireman Sam Live: The Lost Pirate Treasure', attribute_ShowType: 'Theatre', attribute_IlluminateEventType: 'Performance', attribute_IlluminateSubDiscipline: 'CYP Theatre' },
    [{ id: '1800001X', start: '2027-02-19T14:00:00', startUtc: '2027-02-19T14:00:00Z' }], [], now)
  assert.equal(sam.performances[0].category, 'family')
  assert.equal(planShow(home, { id: 'f', name: 'Innocent Sorcerers (18)', attribute_ShowType: 'Film', attribute_IlluminateEventType: 'Screening' }, [], [], now).reason, 'not a stage show (film, exhibition, talk)')
  assert.equal(planShow(home, { id: 't', name: "Touch Tour: The Sorcerer's Apprentice", attribute_ShowType: 'Theatre', attribute_IlluminateEventType: 'N/A' }, [], [], now).performances.length, 0)
})
