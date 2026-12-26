// A seller's cancellation beats a tourism listing (26 Dec 2026, Siegfried's Nottingham benchmark): Trainspotting the
// Musical at Theatre Royal Nottingham was cancelled - all 8 Ticketmaster performances marked cancelled - but Visit
// Nottinghamshire still lists it, so our copy from that site stayed live. A local (council / tourism) listing is
// cancelled when the same show at the same venue on the same UK day has seller listings and every one is cancelled.
// Pure module for node --test.

export interface ShowRow { id: string; title: string; venue_id: string | null; start_date: string; status: string; source: string | null }

const LIVE = new Set(['upcoming', 'on_sale', 'sold_out'])
export const isLocalSource = (s: string | null) => !!s && /_council$/.test(s)
const norm = (t: string) => t.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim()
const ukDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(iso))

/** Ids of live local listings whose seller listings (same title, venue, UK day) all exist and are all cancelled. */
export function cancelledBySeller(rows: ShowRow[]): string[] {
  const sellers = new Map<string, { live: number; cancelled: number }>()
  for (const r of rows) {
    if (isLocalSource(r.source) || !r.venue_id) continue
    const k = `${r.venue_id}|${norm(r.title)}|${ukDay(r.start_date)}`
    const c = sellers.get(k) ?? { live: 0, cancelled: 0 }
    if (r.status === 'cancelled') c.cancelled++
    else if (LIVE.has(r.status)) c.live++
    sellers.set(k, c)
  }
  return rows.filter(r => isLocalSource(r.source) && LIVE.has(r.status) && r.venue_id).filter(r => {
    const c = sellers.get(`${r.venue_id}|${norm(r.title)}|${ukDay(r.start_date)}`)
    return !!c && c.cancelled > 0 && c.live === 0
  }).map(r => r.id)
}
