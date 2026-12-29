// Invented rows for the release checks. Real cities, made-up acts, venues and links. Dates are relative to now.
import { randomUUID } from 'node:crypto'
export const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
/** ISO time `days` ahead at HH:MM UK time. */
export function ukTime(days, hhmm) {
  const day = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
  const guess = new Date(`${day}T${hhmm}:00Z`)
  const shown = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(guess)
  const [h, m] = shown.split(':').map(Number), [wh, wm] = hhmm.split(':').map(Number)
  return new Date(guess.getTime() - ((h * 60 + m) - (wh * 60 + wm)) * 60_000).toISOString()
}
export const ukDay = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(iso))
export const LONG_AGO = '2026-09-01T09:00:00.000Z'

export function venue(o) {
  return { id: randomUUID(), name: 'Fixture Hall', slug: 'fixture-hall-derby', address: '1 Fixture Street', city: 'Derby', postcode: 'DE1 1AA', country: 'GB', capacity: 1200, lat: 52.92, lng: -1.47, website: 'https://fixture-hall.example', image_url: null, created_at: LONG_AGO, ticketmaster_id: null, details: null, ...o }
}
export function event(o) {
  return {
    id: randomUUID(), title: 'Fixture Show', slug: 'fixture-show', description: 'A fixture show.', category: 'concert', venue_id: null, start_date: ukTime(60, '19:30'), end_date: null,
    doors_time: null, image_url: '/event-fallbacks/concert.webp', price_from: null, price_to: null, currency: 'GBP', tickets_url: null, status: 'upcoming', is_featured: false, tags: null,
    created_at: LONG_AGO, updated_at: LONG_AGO, ticketmaster_id: null, onsale_date: null, public_onsale_start: LONG_AGO, public_onsale_end: null, presale_start: null, presale_end: null, presale_name: null,
    on_sale_this_week: false, presale_this_week: false, upcoming_presale: false, newly_announced: false, last_synced_at: LONG_AGO, own_ticket_url: null, source: null, source_url: null,
    viagogo_url: null, stubhub_url: null, gigsberg_url: null, gigsberg_affiliate_url: null, gigsberg_highlighted: false, gigsberg_highlight_until: null, gigsberg_inventory_status: null,
    see_tickets_affiliate_url: null, details: null, merged_into: null, info_links: null, price_source: null, price_checked_at: null, price_manual: false, resale_from: null, resale_source: null,
    ttd_url: null, ttd_price: null, page_hash: null, page_changed_at: LONG_AGO, stubhub_from: null, list_hash: null, is_addon: false, organiser_id: null, boost_until: null, ...o,
  }
}
