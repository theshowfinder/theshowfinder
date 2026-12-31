// The small invented site the smoke test builds and browses.
import { event, venue, ukTime, uuid, LONG_AGO } from './rows.mjs'

const LIVE = ['upcoming', 'on_sale', 'sold_out']
export const ORDER_TOKEN = 'a'.repeat(32)
const hall = venue({ id: uuid(1), name: 'Fixture Hall', slug: 'fixture-hall-derby' })
// Leeds is kept for the outage checks: nothing opens these pages before the database "fails".
const outageHall = venue({ id: uuid(2), name: 'Outage Hall', slug: 'outage-hall-leeds', city: 'Leeds', postcode: 'LS1 1AA', address: '2 Fixture Street', lat: 53.8, lng: -1.55 })
const quietHall = venue({ id: uuid(3), name: 'Quiet Hall', slug: 'quiet-hall-derby' })   // nothing on: noindex is right
const theatre = venue({ id: uuid(4), name: 'Savoy Theatre', slug: 'savoy-theatre-london', city: 'London', postcode: 'WC2R 0ET', address: '1 Fixture Lane', lat: 51.51, lng: -0.12 })
const arenas = [5, 6, 7].map(n => venue({ id: uuid(n), name: `Fixture Arena ${n}`, slug: `fixture-arena-${n}-hull`, city: 'Hull', postcode: 'HU1 1AA', address: `${n} Arena Way`, lat: 53.74, lng: -0.33 }))
const museum = venue({ id: uuid(8), name: 'Twist Museum', slug: 'twist-museum-derby' })
const lift = venue({ id: uuid(9), name: 'The Chimney Lift at Battersea Power Station', slug: 'the-chimney-lift-at-battersea-power-station-london', city: 'London', postcode: 'SW11 8AL', address: '3 Fixture Lane', lat: 51.48, lng: -0.14 })
const act = { id: uuid(10), name: 'The Fixture Players', slug: 'the-fixture-players', bio: 'An invented act used by the release checks.', genre: 'Rock', image_url: 'https://s1.ticketm.net/dam/a/fixture.jpg', website: null, spotify_id: null, created_at: LONG_AGO, ticketmaster_id: null, description: null, tour_name: null, onsale_date: null, tickets_url: null, is_featured: false, gigsberg_url: null, viagogo_url: null, stubhub_url: null, vivid_seats_url: null, featured_onsale: false, see_tickets_url: null, eventim_url: null, axs_url: null, gigantic_url: null, bio_source: null, wikipedia_url: null, social_links: null, enriched_at: null, musicbrainz_id: null, musicbrainz_checked_at: null, merged_into: null, aliases: null, not_same_as: null }
const outageAct = { ...act, id: uuid(11), name: 'The Outage Band', slug: 'the-outage-band' }
const restingAct = { ...act, id: uuid(12), name: 'The Resting Band', slug: 'the-resting-band', image_url: null }   // no dates: noindex is right
const organiser = { id: uuid(20), email: 'organiser@example.com', name: 'Fixture Promotions', slug: 'fixture-promotions', website: null, bio: null, logo_url: null, instagram: null, facebook: null, plan: 'free', plan_status: null, created_at: LONG_AGO, stripe_account_id: 'acct_fixture', stripe_charges_enabled: true, stripe_payouts_enabled: true, stripe_details_submitted: true, paid_tickets_approved: true, stripe_fees_collector: 'application' }
const base = { venue_id: hall.id }
// A time inside "this weekend" whatever day the check runs: the coming Saturday evening, or late today on a weekend.
const weekday = new Date().getUTCDay()
const thisWeekend = weekday === 0 || weekday === 6 ? ukTime(0, '23:30') : ukTime(6 - weekday, '19:30')

export const EVENTS = {
  // Four sellers side by side: the page every ticket button matters on.
  compared: event({ ...base, id: uuid(100), title: 'The Fixture Players', slug: 'the-fixture-players-derby', start_date: ukTime(60, '19:30'), ticketmaster_id: 'TMFIXTURE1', tickets_url: 'https://www.ticketmaster.co.uk/event/TMFIXTURE1', see_tickets_affiliate_url: 'https://www.seetickets.com/event/fixture/1', gigsberg_affiliate_url: 'https://www.gigsberg.com/fixture/1', gigsberg_inventory_status: 'available', stubhub_url: 'https://www.stubhub.co.uk/fixture/event/900001/', price_from: 25, details: { promoter: 'Fixture Live Ltd' } }),
  matinee: event({ ...base, id: uuid(101), title: 'Fixture Musical', slug: 'fixture-musical-matinee', category: 'theatre', start_date: ukTime(61, '14:30'), ticketmaster_id: 'TMFIXTURE2', tickets_url: 'https://www.ticketmaster.co.uk/event/TMFIXTURE2', see_tickets_affiliate_url: 'https://www.seetickets.com/event/fixture/2' }),
  evening: event({ ...base, id: uuid(102), title: 'Fixture Musical', slug: 'fixture-musical-evening', category: 'theatre', start_date: ukTime(61, '19:30'), ticketmaster_id: 'TMFIXTURE3', tickets_url: 'https://www.ticketmaster.co.uk/event/TMFIXTURE3', see_tickets_affiliate_url: 'https://www.seetickets.com/event/fixture/3' }),
  duplicate: event({ ...base, id: uuid(103), title: 'The Fixture Players - VIP Package', slug: 'the-fixture-players-vip', start_date: ukTime(60, '19:30'), ticketmaster_id: 'TMFIXTURE4', tickets_url: 'https://www.ticketmaster.co.uk/event/TMFIXTURE4' }),
  merged: event({ ...base, id: uuid(104), title: 'The Fixture Players', slug: 'the-fixture-players-copy', start_date: ukTime(60, '19:30'), source: 'gigsberg', merged_into: uuid(100) }),
  cancelled: event({ ...base, id: uuid(105), title: 'Fixture Cancelled Gig', slug: 'fixture-cancelled-gig', start_date: ukTime(62, '19:30'), status: 'cancelled', tickets_url: 'https://www.ticketmaster.co.uk/event/TMFIXTURE5', see_tickets_affiliate_url: 'https://www.seetickets.com/event/fixture/5' }),
  past: event({ ...base, id: uuid(106), title: 'Fixture Past Gig', slug: 'fixture-past-gig', start_date: ukTime(-10, '19:30'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMFIXTURE6' }),
  parking: event({ ...base, id: uuid(107), title: 'Fixture Festival - Car Park', slug: 'fixture-festival-car-park', start_date: ukTime(60, '18:00'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMFIXTURE7', see_tickets_affiliate_url: 'https://www.seetickets.com/event/fixture/7', is_addon: true }),
  own: event({ ...base, id: uuid(108), title: 'Fixture Night at the Hall', slug: 'fixture-night-at-the-hall', start_date: ukTime(40, '20:00'), source: 'organiser', organiser_id: organiser.id, description: 'An evening of invented music.' }),
  // One seller, venue facts and a price: indexed ONLY because the act has other dates, so a failed lookup shows.
  tourDate: event({ ...base, id: uuid(109), title: 'The Fixture Players Late Show', slug: 'the-fixture-players-late-show', start_date: ukTime(75, '19:30'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMFIXTURE8', price_from: 20 }),
  tourDate2: event({ ...base, id: uuid(110), title: 'The Fixture Players Winter Show', slug: 'the-fixture-players-winter-show', start_date: ukTime(90, '19:30'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMFIXTURE9', price_from: 20 }),
  // One seller and a doors time: indexed ONLY because of the price in the See Tickets catalogue.
  cataloguePrice: event({ ...base, id: uuid(112), title: 'Fixture Priced Gig', slug: 'fixture-priced-gig', start_date: ukTime(64, '19:30'), doors_time: ukTime(64, '18:30'), see_tickets_affiliate_url: 'https://www.seetickets.com/event/fixture/8' }),
  // Leeds, for the outage checks: ten comedy nights (just enough for an indexed comedy page), one within the week.
  ...Object.fromEntries([3, 70, 75, 80, 85, 90, 95, 100, 105, 110].map((days, i) => [`leeds${i}`, event({ venue_id: uuid(2), id: uuid(120 + i), title: `Outage Comedy Night ${i + 1}`, slug: `outage-comedy-night-${i + 1}`, category: 'comedy', start_date: ukTime(days, '19:30'), tickets_url: `https://www.ticketmaster.co.uk/event/TMLEEDS${i}`, see_tickets_affiliate_url: `https://www.seetickets.com/event/leeds/${i}` })])),
  leedsWeekend: event({ venue_id: uuid(2), id: uuid(140), title: 'Outage Weekend Gig', slug: 'outage-weekend-gig', start_date: thisWeekend, tickets_url: 'https://www.ticketmaster.co.uk/event/TMLEEDSW', see_tickets_affiliate_url: 'https://www.seetickets.com/event/leeds/w' }),
  // West End: one show, three performances.
  ...Object.fromEntries([130, 131, 132].map((days, i) => [`westEnd${i}`, event({ venue_id: uuid(4), id: uuid(160 + i), title: 'Fixture Phantom', slug: `fixture-phantom-${i + 1}`, category: 'theatre', start_date: ukTime(days, '19:30'), tickets_url: `https://www.ticketmaster.co.uk/event/TMWE${i}`, see_tickets_affiliate_url: `https://www.seetickets.com/event/we/${i}` })])),
  // Sold out with resale listed: just enough for /hot-tickets and /gigsberg to be indexed.
  ...Object.fromEntries([0, 1, 2, 3, 4, 5].map(i => [`soldOut${i}`, event({ venue_id: uuid(5 + (i % 3)), id: uuid(170 + i), title: `Fixture Sellout ${'ABCDEF'[i]}`, slug: `fixture-sellout-${i}`, status: 'sold_out', start_date: ukTime(140 + i, '19:30'), tickets_url: `https://www.ticketmaster.co.uk/event/TMSO${i}`, stubhub_url: `https://www.stubhub.co.uk/fixture/event/91000${i}/`, stubhub_from: 80, gigsberg_affiliate_url: `https://www.gigsberg.com/fixture/so${i}`, gigsberg_inventory_status: 'available', resale_from: 70 })])),
  // One seller, StubHub, whose price is what gets it indexed (Masters Snooker, Swan Lake: 71 such pages were noindex).
  stubhubPriced: event({ ...base, id: uuid(180), title: 'The Fixture Players Arena Show', slug: 'the-fixture-players-arena-show', start_date: ukTime(150, '19:30'), source: 'stubhub', stubhub_url: 'https://www.stubhub.co.uk/fixture/event/920000/', stubhub_from: 95 }),
  postponed: event({ ...base, id: uuid(181), title: 'Fixture Postponed Gig', slug: 'fixture-postponed-gig', start_date: ukTime(151, '19:30'), status: 'postponed', tickets_url: 'https://www.ticketmaster.co.uk/event/TMPP', see_tickets_affiliate_url: 'https://www.seetickets.com/event/pp', price_from: 20 }),
  vanished: event({ ...base, id: uuid(182), title: 'Fixture Vanished Gig', slug: 'fixture-vanished-gig', start_date: ukTime(152, '19:30'), status: 'cancelled', tickets_url: 'https://www.ticketmaster.co.uk/event/TMVG', details: { removed_from_ticketmaster_at: LONG_AGO } }),
  // The same, stored as what it is (migration 157). It still has seller links: none may show.
  unlisted: event({ ...base, id: uuid(216), title: 'Fixture Unlisted Gig', slug: 'fixture-unlisted-gig', start_date: ukTime(152, '20:30'), status: 'unlisted', tickets_url: 'https://www.ticketmaster.co.uk/event/TMUG', see_tickets_affiliate_url: 'https://www.seetickets.com/event/ug', stubhub_url: 'https://www.stubhub.co.uk/fixture/event/920216/', gigsberg_affiliate_url: 'https://www.gigsberg.com/fixture/ug', gigsberg_inventory_status: 'available', gigsberg_highlighted: true, resale_from: 60, price_from: 20 }),
  notOnSale: event({ ...base, id: uuid(183), title: 'Fixture Future Sale', slug: 'fixture-future-sale', start_date: ukTime(153, '19:30'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMFS', see_tickets_affiliate_url: 'https://www.seetickets.com/event/fs', onsale_date: ukTime(20, '10:00'), public_onsale_start: ukTime(20, '10:00'), price_from: 30 }),
  // Copies that point at each other: `copyMain` is the main listing of the group, but was later merged into `copyKept`.
  copyKept: event({ ...base, id: uuid(184), title: 'Fixture Boomerang', slug: 'fixture-boomerang-kept', start_date: ukTime(154, '19:30'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMBK', see_tickets_affiliate_url: 'https://www.seetickets.com/event/bk' }),
  copyMain: event({ ...base, id: uuid(185), title: 'Fixture Boomerang', slug: 'fixture-boomerang-main', start_date: ukTime(154, '19:30'), source: 'derby_council', merged_into: uuid(184) }),
  // A chain (merged, then merged again), and copies hidden by the listing check with and without a kept listing.
  chainOld: event({ ...base, id: uuid(186), title: 'The Fixture Players', slug: 'the-fixture-players-chain', start_date: ukTime(60, '19:30'), merged_into: uuid(104) }),
  hiddenTwin: event({ ...base, id: uuid(187), title: 'The Fixture Players', slug: 'the-fixture-players-hidden', start_date: ukTime(60, '19:30'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMHT', see_tickets_affiliate_url: 'https://www.seetickets.com/event/ht' }),
  hiddenAlone: event({ ...base, id: uuid(188), title: 'Fixture Test Listing', slug: 'fixture-test-listing', start_date: ukTime(155, '19:30'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMHA', see_tickets_affiliate_url: 'https://www.seetickets.com/event/ha' }),
  // Timed entry: other dates, times and ticket types of one attraction. `slotCopy` was merged into `runA` (same slot), and
  // `slotRenamed` is Ticketmaster's listing DDDDDDDD, which used to be called PEAK: the two recorded equivalents.
  slotLater: event({ venue_id: uuid(8), id: uuid(230), title: 'Twist Museum PEAK', slug: 'twist-museum-peak-CCCCCCCC', start_date: ukTime(189, '15:30'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMS1' }),
  slotRenamed: event({ venue_id: uuid(8), id: uuid(231), title: 'Twist Museum STANDARD', slug: 'twist-museum-standard-DDDDDDDD', start_date: ukTime(189, '10:00'), ticketmaster_id: 'G5vYDDDDDDDD', tickets_url: 'https://www.ticketmaster.co.uk/event/TMS2' }),
  slotCopy: event({ venue_id: uuid(8), id: uuid(232), title: 'Twist Museum PEAK', slug: 'twist-museum-peak-EEEEEEEE', start_date: ukTime(189, '12:00'), merged_into: uuid(189) }),
  liftA: event({ venue_id: uuid(9), id: uuid(233), title: 'The Chimney Lift at Battersea Power Station', slug: 'the-chimney-lift-at-battersea-power-station-AAAAAAAA', start_date: ukTime(200, '11:00'), tickets_url: 'https://www.ticketmaster.co.uk/event/TML1' }),
  liftB: event({ venue_id: uuid(9), id: uuid(234), title: 'The Chimney Lift at Battersea Power Station', slug: 'the-chimney-lift-at-battersea-power-station-BBBBBBBB', start_date: ukTime(201, '16:00'), tickets_url: 'https://www.ticketmaster.co.uk/event/TML2' }),
  // Removed listings: timed entry to a place, an act with two nights left at one hall, and an act touring two towns.
  ...Object.fromEntries([['runA', 189, 8, 'twist-museum-peak-AAAAAAAA'], ['runB', 190, 8, 'twist-museum-peak-BBBBBBBB'], ['nightA', 210, 1, 'fixture-residents-AAAAAAAA'], ['nightB', 211, 1, 'fixture-residents-BBBBBBBB'], ['townA', 191, 1, 'fixture-tourers-AAAAAAAA'], ['townB', 192, 2, 'fixture-tourers-BBBBBBBB']].map(([k, id, v, slug]) => [k, event({ venue_id: uuid(v), id: uuid(id), title: { t: 'Twist Museum PEAK', r: 'Fixture Residents' }[slug.startsWith('twist') ? 't' : slug.at(8)] ?? 'Fixture Tourers', slug, start_date: ukTime(id, '12:00'), tickets_url: `https://www.ticketmaster.co.uk/event/TM${id}` })])),
  // Real listing (AO Arena, 27 Jan 2027): Live Nation says 18:00 is doors; the feed gives one time and no doors.
  twoDoor: event({ venue_id: uuid(5), id: uuid(212), title: 'Two Door Cinema Club', slug: 'two-door-cinema-club-_uJFLQDe', start_date: ukTime(28, '18:00'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMTDCC', description: 'Over 14s only in the standing area. A max of 6 tickets per person and per household applies.', details: { promoter: 'LIVE NATION MUSIC UK LTD', support: ['Circa Waves', 'ARKAYLA'] } }),
  // One seller, no price: indexed ONLY because its text gives a doors time (the start is then known too).
  doorsInText: event({ ...base, id: uuid(213), title: 'The Fixture Players Doors Show', slug: 'the-fixture-players-doors-show', start_date: ukTime(156, '19:30'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMDT', description: 'DOORS: 18:30 START: 19:30' }),
  outdoorsInText: event({ ...base, id: uuid(214), title: 'The Fixture Players Garden Show', slug: 'the-fixture-players-garden-show', start_date: ukTime(157, '19:30'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMOD', description: 'Held outdoors from 7pm.' }),
  // Ticketmaster listed the show again: the listing this was merged into is cancelled, so this one stands on its own.
  relistedOld: event({ ...base, id: uuid(215), title: 'Fixture Relisted', slug: 'fixture-relisted-old', start_date: ukTime(158, '19:30'), status: 'cancelled', tickets_url: 'https://www.ticketmaster.co.uk/event/TMRO' }),
  relisted: event({ ...base, id: uuid(216), title: 'Fixture Relisted', slug: 'fixture-relisted', start_date: ukTime(158, '19:30'), merged_into: uuid(215), tickets_url: 'https://www.ticketmaster.co.uk/event/TMRN', see_tickets_affiliate_url: 'https://www.seetickets.com/event/rn' }),
  offCopy: event({ ...base, id: uuid(217), title: 'Fixture Relisted', slug: 'fixture-relisted-council', start_date: ukTime(158, '19:30'), merged_into: uuid(215), source: 'derby_council', category: 'local', own_ticket_url: 'https://council.example/x' }),
  // Merged into each other: one page, not two and not a loop.
  ringA: event({ ...base, id: uuid(218), title: 'Fixture Ring', slug: 'fixture-ring-a', start_date: ukTime(159, '19:30'), merged_into: uuid(219), tickets_url: 'https://www.ticketmaster.co.uk/event/TMRA', see_tickets_affiliate_url: 'https://www.seetickets.com/event/ra' }),
  ringB: event({ ...base, id: uuid(219), title: 'Fixture Ring', slug: 'fixture-ring-b', start_date: ukTime(159, '19:30'), merged_into: uuid(218), tickets_url: 'https://www.ticketmaster.co.uk/event/TMRB', see_tickets_affiliate_url: 'https://www.seetickets.com/event/rb' }),
  // Sold out with no seller's page, and a Gigsberg page whose last check found nothing.
  soldOutNoSeller: event({ ...base, id: uuid(220), title: 'Fixture Full House', slug: 'fixture-full-house', start_date: ukTime(161, '19:30'), status: 'sold_out', source: 'see_tickets', price_from: 20 }),
  emptyResale: event({ ...base, id: uuid(221), title: 'Fixture Empty Resale', slug: 'fixture-empty-resale', start_date: ukTime(162, '19:30'), source: 'gigsberg', gigsberg_affiliate_url: 'https://www.gigsberg.com/fixture/empty', gigsberg_inventory_status: 'no_inventory' }),
  // Its sale opened within this week: has an /on-sale-this-week page.
  onSaleNow: event({ venue_id: uuid(5), id: uuid(193), title: 'The Outage Band', slug: 'the-outage-band-on-sale', start_date: ukTime(160, '19:30'), onsale_date: new Date(Date.now() - 60_000).toISOString(), public_onsale_start: new Date(Date.now() - 60_000).toISOString(), tickets_url: 'https://www.ticketmaster.co.uk/event/TMOS', see_tickets_affiliate_url: 'https://www.seetickets.com/event/os' }),
  outage: event({ ...base, id: uuid(111), title: 'Fixture Outage Gig', slug: 'fixture-outage-gig', start_date: ukTime(63, '19:30'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMFIXTUREA', see_tickets_affiliate_url: 'https://www.seetickets.com/event/fixture/6' }),
}
/** A show announced while the checks run: The Fixture Players, this weekend at Fixture Hall. */
export function addEncore(db, title) {
  const e = event({ ...base, id: uuid(150), title, slug: 'fixture-encore-night', start_date: thisWeekend, tickets_url: 'https://www.ticketmaster.co.uk/event/TMENCORE', see_tickets_affiliate_url: 'https://www.seetickets.com/event/fixture/9', price_from: 20 })
  db.tables.events.push(e)
  db.tables.event_artists.push({ event_id: e.id, artist_id: act.id, is_headliner: true, order: 0, source: null, created_at: LONG_AGO })
  db.tables.event_canonical_map.push({ id: e.id, canonical_id: e.id, is_package: false, is_canonical: true, refreshed_at: LONG_AGO })
}
export const PARTNER = { id: uuid(200), city: 'Derby', name: 'Fixture Kitchen', category: 'restaurant', description: 'An invented restaurant.', website_url: 'https://kitchen.example', logo_url: null, photo_urls: [], address: '2 Fixture Street', postcode: 'DE1 1AB', package: 'standard', offer_text: null, booking_url: null, lat: 52.92, lng: -1.47, status: 'active' }
export const TICKET = { id: uuid(30), event_id: EVENTS.own.id, name: 'Standard', price_pence: 1500, capacity: 100, sold: 0, max_per_order: 6, sales_start: null, sales_end: null, sort: 0, created_at: LONG_AGO, active: true }
export const ORDER_ID = uuid(40)
const story = { slug: 'fixture-players-announce-tour', dedupe_key: 'fixture', artist_id: act.id, artist_name: act.name, artist_slug: act.slug, story_type: 'tour', headline: 'The Fixture Players announce a UK tour', template_headline: 'The Fixture Players announce a UK tour', standfirst: 'Three invented dates at Fixture Hall in Derby.', headline_source: 'template', image_url: act.image_url, image_url_large: act.image_url, facts: {}, event_ids: [uuid(100), uuid(109)], score: 10, is_headline: true, status: 'published', published_at: new Date(Date.now() - 86_400_000).toISOString(), updated_at: LONG_AGO, alerted_at: null, alert_preview_at: null }

export const tables = {
  venues: [hall, outageHall, quietHall, theatre, museum, lift, ...arenas], local_businesses: [PARTNER], artists: [act, outageAct, restingAct], organisers: [organiser], events: Object.values(EVENTS), ticket_types: [TICKET], ticket_orders: [], tickets: [], discount_codes: [],
  event_artists: ['compared', 'duplicate', 'tourDate', 'tourDate2', 'stubhubPriced', 'doorsInText', 'outdoorsInText'].map(k => ({ event_id: EVENTS[k].id, artist_id: act.id, is_headliner: true, order: 0, source: null, created_at: LONG_AGO }))
    .concat(['leeds0', 'leeds1', 'leeds2', 'onSaleNow'].map(k => ({ event_id: EVENTS[k].id, artist_id: outageAct.id, is_headliner: true, order: 0, source: null, created_at: LONG_AGO }))),
  tours: [], tour_dates: [],
  see_tickets_catalogue_events: [{ id: 'st8', matched_event_id: EVENTS.cataloguePrice.id, min_price: 22, max_price: 30, gone_at: null }],
  event_canonical_map: Object.values(EVENTS).filter(e => LIVE.includes(e.status)).map(e => ({ id: e.id, canonical_id: e.id === EVENTS.copyKept.id ? EVENTS.copyMain.id : ['duplicate', 'merged'].some(k => EVENTS[k].id === e.id) ? EVENTS.compared.id : e.id, is_package: e.id === EVENTS.duplicate.id, is_canonical: !['duplicate', 'merged', 'copyKept'].some(k => EVENTS[k].id === e.id), refreshed_at: LONG_AGO })),
  listing_hides: [{ event_id: EVENTS.hiddenTwin.id, reason: `Listed twice: same title, venue and start time as ${EVENTS.compared.id}` }, { event_id: EVENTS.hiddenAlone.id, reason: 'Test listing' }], news_stories: [{ id: uuid(50), ...story }, { id: uuid(51), ...story, slug: 'fixture-outage-story', dedupe_key: 'fixture-outage', published_at: new Date(Date.now() - 120 * 86_400_000).toISOString() }],
}

// The two public views, following their live definitions (read 29 Dec 2026).
const withVenue = t => t.events.flatMap(e => { const v = t.venues.find(x => x.id === e.venue_id); return v ? [{ ...e, venue_name: v.name, venue_city: v.city, venue_postcode: v.postcode, venue_capacity: v.capacity, venue_slug: v.slug }] : [] })
export const views = {
  events_with_venue: withVenue,
  listed_events_with_venue: t => withVenue(t).filter(e => !e.is_addon && !e.merged_into && !t.listing_hides.some(h => h.event_id === e.id) && t.event_canonical_map.find(m => m.id === e.id)?.is_canonical !== false),
  artists_with_upcoming: t => t.artists.flatMap(a => {
    const on = t.event_artists.filter(x => x.artist_id === a.id).map(x => t.events.find(e => e.id === x.event_id)).filter(e => e && LIVE.includes(e.status) && Date.parse(e.start_date) > Date.now())
    return on.length ? [{ id: a.id, name: a.name, slug: a.slug, image_url: a.image_url, genre: a.genre, upcoming_count: on.length, next_date: on.map(e => e.start_date).sort()[0] }] : []
  }),
}

export const rpc = {
  refresh_event_canonical: () => 1, refresh_event_prices: () => null, refresh_ttd_links: () => null,
  take_changed_event_pages: () => [{ slug: EVENTS.compared.slug, venue_slug: 'fixture-hall-derby', artist_slugs: [act.slug], list_changed: true }],
  bump_outbound_click: () => null, bump_event_stat: () => null, bump_venue_view: () => null, city_story_ids: () => [{ id: uuid(50) }], onsale_reissued_ids: () => [], show_dates: () => [],
  // One tile per listed show, soonest first (the live function also groups tours).
  browse_show_tiles: (a, db) => {
    const on = views.listed_events_with_venue(db.tables).filter(e => LIVE.includes(e.status) && Date.parse(e.start_date) > Date.now() && (!a.p_category || e.category === a.p_category) && (!a.p_city || e.venue_city === a.p_city)).sort((x, y) => x.start_date.localeCompare(y.start_date))
    return on.slice(a.p_offset ?? 0, (a.p_offset ?? 0) + (a.p_limit ?? 24)).map(e => ({ event_id: e.id, date_count: 1, last_date: e.start_date, city_count: 1, home_dates: 1, in_home_city: false, other_cities: [], other_city_count: 0, total_groups: on.length }))
  },
  // Same steps as the live function: hold the tickets, return the price, fee and organiser account.
  reserve_paid_tickets: (a, db) => {
    const t = db.tables.ticket_types.find(x => x.id === a.p_type)
    if (!t?.active) return { error: 'not_found' }
    if (a.p_qty > t.max_per_order) return { error: 'too_many' }
    if (t.sold + a.p_qty > t.capacity) return { error: 'sold_out' }
    const fee = Math.round(t.price_pence * 0.06) + 49
    t.sold += a.p_qty
    db.tables.ticket_orders.push({ id: ORDER_ID, event_id: t.event_id, ticket_type_id: t.id, buyer_name: a.p_name, buyer_email: a.p_email, quantity: a.p_qty, ticket_price_pence: t.price_pence, fee_pence: fee * a.p_qty, total_pence: (t.price_pence + fee) * a.p_qty, status: 'pending', access_token: ORDER_TOKEN, created_at: new Date().toISOString(), stripe_account_id: organiser.stripe_account_id, stripe_session_id: null, stripe_payment_intent: null })
    return [{ order_id: ORDER_ID, access_token: ORDER_TOKEN, unit_price: t.price_pence, unit_fee: fee, stripe_account: organiser.stripe_account_id, unit_discount: 0 }]
  },
  // Issues the tickets once: a second call for the same order returns false.
  confirm_paid_order: (a, db) => {
    const o = db.tables.ticket_orders.find(x => x.id === a.p_order)
    if (!o || o.status === 'confirmed') return false
    Object.assign(o, { status: 'confirmed', stripe_payment_intent: a.p_intent, confirmed_at: new Date().toISOString() })
    for (let i = 0; i < o.quantity; i++) db.tables.tickets.push({ id: uuid(60 + i), order_id: o.id, event_id: o.event_id, ticket_type_id: o.ticket_type_id, code: `AB12CD34E${i}`, checked_in_at: null, created_at: new Date().toISOString() })
    return true
  },
}
