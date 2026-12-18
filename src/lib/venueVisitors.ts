// Visitors per venue on our site over the last 30 days (venue_views_daily, migration 148; counted by
// VenueViewBeacon on show and venue pages). Keyed by lower-cased venue name, as outreach leads store it. Fails soft:
// before the migration runs, or on any error, it returns an empty map and nothing quotes a number.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any

export interface VenueVisitors { byVenue: Map<string, number>; byCity: Map<string, number> }

export async function loadVenueVisitors(db: Loose, days = 30): Promise<VenueVisitors> {
  const byVenue = new Map<string, number>(), byCity = new Map<string, number>()
  try {
    const { data, error } = await db.rpc('venue_visitors', { p_days: days })
    if (error) return { byVenue, byCity }
    for (const r of (data ?? []) as Array<{ venue_name: string; city: string | null; visitors: number }>) {
      const n = Number(r.visitors) || 0
      const k = r.venue_name.trim().toLowerCase()
      byVenue.set(k, (byVenue.get(k) ?? 0) + n)
      if (r.city) byCity.set(r.city, (byCity.get(r.city) ?? 0) + n)
    }
  } catch { /* not there yet */ }
  return { byVenue, byCity }
}

export const visitorsFor = (v: VenueVisitors, venue: string | null | undefined) => venue ? v.byVenue.get(venue.trim().toLowerCase()) ?? 0 : 0
