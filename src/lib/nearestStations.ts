// Nearest stations to a venue (Chris, 21 Dec 2026: useful, factual pages). Computed from the venue's position and
// NaPTAN's list of Great Britain's rail, Underground, DLR, Metro, Subway and tram stations (Department for Transport,
// Open Government Licence v3.0; src/data/ukStations.json, rebuilt by scripts/build-uk-stations.py). Distances are
// straight-line, and the page says so. Pure module for node --test: the station list is passed in.

export type StationRow = [name: string, type: string, lat: number, lng: number]
export interface NearStation { name: string; type: string; miles: number }

const RAIL_MAX_KM = 2.0
const LOCAL_MAX_KM = 1.2   // Underground, DLR, Metro, Subway, tram stops

export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180
  const dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2
  return 6371 * 2 * Math.asin(Math.sqrt(h))
}

/** The nearest rail station (within 2 km) and the nearest Underground/DLR/Metro/Subway/tram stop (within 1.2 km). */
export function nearestStations(lat: number | null | undefined, lng: number | null | undefined, stations: StationRow[]): NearStation[] {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return []
  let rail: { s: StationRow; km: number } | null = null
  let local: { s: StationRow; km: number } | null = null
  for (const s of stations) {
    if (Math.abs(s[2] - lat) > 0.03 || Math.abs(s[3] - lng) > 0.05) continue   // quick box: ~3 km
    const km = distanceKm(lat, lng, s[2], s[3])
    if (s[1] === 'Rail') { if (km <= RAIL_MAX_KM && (!rail || km < rail.km)) rail = { s, km } }
    else if (km <= LOCAL_MAX_KM && (!local || km < local.km)) local = { s, km }
  }
  return [rail, local].filter((x): x is { s: StationRow; km: number } => !!x)
    .sort((a, b) => a.km - b.km)
    .map(({ s, km }) => ({ name: s[0], type: s[1], miles: Math.round(km * 0.621371 * 10) / 10 }))
}

/** "Leeds station (0.4 miles)" / "Waterloo Underground (0.2 miles)" / "St Peter's Square tram stop (0.3 miles)". */
export function stationLabel(s: NearStation): string {
  const what = s.type === 'Rail' ? 'station' : s.type === 'Tram' ? 'tram stop' : s.type
  const dist = s.miles < 0.1 ? 'next to the venue' : `${s.miles.toFixed(1)} miles`
  return `${s.name} ${what} (${dist})`
}
