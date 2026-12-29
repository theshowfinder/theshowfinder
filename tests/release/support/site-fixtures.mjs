// The small invented site the smoke test builds and browses.
import { event, venue, ukTime, uuid, LONG_AGO } from './rows.mjs'

const LIVE = ['upcoming', 'on_sale', 'sold_out']
export const ORDER_TOKEN = 'a'.repeat(32)
const hall = venue({ id: uuid(1), name: 'Fixture Hall', slug: 'fixture-hall-derby' })
// Leeds is kept for the outage checks: nothing opens these pages before the database "fails".
const outageHall = venue({ id: uuid(2), name: 'Outage Hall', slug: 'outage-hall-leeds', city: 'Leeds', postcode: 'LS1 1AA', address: '2 Fixture Street', lat: 53.8, lng: -1.55 })
const quietHall = venue({ id: uuid(3), name: 'Quiet Hall', slug: 'quiet-hall-derby' })   // nothing on: noindex is right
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
  compared: event({ ...base, id: uuid(100), title: 'The Fixture Players', slug: 'the-fixture-players-derby', start_date: ukTime(60, '19:30'), ticketmaster_id: 'TMFIXTURE1', tickets_url: 'https://www.ticketmaster.co.uk/event/TMFIXTURE1', see_tickets_affiliate_url: 'https://www.seetickets.com/event/fixture/1', gigsberg_affiliate_url: 'https://www.gigsberg.com/fixture/1', gigsberg_inventory_status: 'available', stubhub_url: 'https://www.stubhub.co.uk/fixture/event/900001/', price_from: 25 }),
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
  outage: event({ ...base, id: uuid(111), title: 'Fixture Outage Gig', slug: 'fixture-outage-gig', start_date: ukTime(63, '19:30'), tickets_url: 'https://www.ticketmaster.co.uk/event/TMFIXTUREA', see_tickets_affiliate_url: 'https://www.seetickets.com/event/fixture/6' }),
}
/** A show announced while the checks run: The Fixture Players, this weekend at Fixture Hall. */
export function addEncore(db, title) {
  const e = event({ ...base, id: uuid(150), title, slug: 'fixture-encore-night', start_date: thisWeekend, tickets_url: 'https://www.ticketmaster.co.uk/event/TMENCORE', see_tickets_affiliate_url: 'https://www.seetickets.com/event/fixture/9', price_from: 20 })
  db.tables.events.push(e)
  db.tables.event_artists.push({ event_id: e.id, artist_id: act.id, is_headliner: true, order: 0, source: null, created_at: LONG_AGO })
  db.tables.event_canonical_map.push({ id: e.id, canonical_id: e.id, is_package: false, is_canonical: true, refreshed_at: LONG_AGO })
}
export const TICKET = { id: uuid(30), event_id: EVENTS.own.id, name: 'Standard', price_pence: 1500, capacity: 100, sold: 0, max_per_order: 6, sales_start: null, sales_end: null, sort: 0, created_at: LONG_AGO, active: true }
export const ORDER_ID = uuid(40)
const story = { slug: 'fixture-players-announce-tour', dedupe_key: 'fixture', artist_id: act.id, artist_name: act.name, artist_slug: act.slug, story_type: 'tour', headline: 'The Fixture Players announce a UK tour', template_headline: 'The Fixture Players announce a UK tour', standfirst: 'Three invented dates at Fixture Hall in Derby.', headline_source: 'template', image_url: act.image_url, image_url_large: act.image_url, facts: {}, event_ids: [uuid(100), uuid(109)], score: 10, is_headline: true, status: 'published', published_at: new Date(Date.now() - 86_400_000).toISOString(), updated_at: LONG_AGO, alerted_at: null, alert_preview_at: null }

export const tables = {
  venues: [hall, outageHall, quietHall], artists: [act, outageAct, restingAct], organisers: [organiser], events: Object.values(EVENTS), ticket_types: [TICKET], ticket_orders: [], tickets: [], discount_codes: [],
  event_artists: ['compared', 'duplicate', 'tourDate', 'tourDate2'].map(k => ({ event_id: EVENTS[k].id, artist_id: act.id, is_headliner: true, order: 0, source: null, created_at: LONG_AGO }))
    .concat(['leeds0', 'leeds1', 'leeds2'].map(k => ({ event_id: EVENTS[k].id, artist_id: outageAct.id, is_headliner: true, order: 0, source: null, created_at: LONG_AGO }))),
  tours: [], tour_dates: [],
  see_tickets_catalogue_events: [{ id: 'st8', matched_event_id: EVENTS.cataloguePrice.id, min_price: 22, max_price: 30, gone_at: null }],
  event_canonical_map: Object.values(EVENTS).filter(e => LIVE.includes(e.status)).map(e => ({ id: e.id, canonical_id: ['duplicate', 'merged'].some(k => EVENTS[k].id === e.id) ? EVENTS.compared.id : e.id, is_package: e.id === EVENTS.duplicate.id, is_canonical: !['duplicate', 'merged'].some(k => EVENTS[k].id === e.id), refreshed_at: LONG_AGO })),
  listing_hides: [], news_stories: [{ id: uuid(50), ...story }, { id: uuid(51), ...story, slug: 'fixture-outage-story', dedupe_key: 'fixture-outage', published_at: new Date(Date.now() - 120 * 86_400_000).toISOString() }],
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
