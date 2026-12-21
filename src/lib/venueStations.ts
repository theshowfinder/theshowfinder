// Server-side: nearest stations for a venue from the bundled NaPTAN list (see nearestStations.ts).
import UK_STATIONS from '@/data/ukStations.json'
import { nearestStations, type NearStation, type StationRow } from '@/lib/nearestStations'

export function stationsNearVenue(venue: { lat?: number | null; lng?: number | null } | null | undefined): NearStation[] {
  return venue ? nearestStations(venue.lat ?? null, venue.lng ?? null, UK_STATIONS as unknown as StationRow[]) : []
}
