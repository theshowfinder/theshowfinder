// Which places the Gigsberg sweep searches: our 40 cities first, then every other town that has at least one
// upcoming show on the site. Pure (no '@/' imports) so it runs under `node --test`.

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim()

export function sweepPlaces(cities: readonly string[], venueCities: readonly (string | null | undefined)[]): string[] {
  const seen = new Set(cities.map(c => c.toLowerCase()))
  const towns = new Map<string, string>()
  for (const raw of venueCities) {
    const name = tidy(raw ?? '')
    const key = name.toLowerCase()
    // Real town names only: no postcodes / numbers, no "London, UK" style or over-long values.
    if (!name || name.length > 30 || /\d|,/.test(name) || seen.has(key) || towns.has(key)) continue
    towns.set(key, name)
  }
  return [...cities, ...[...towns.values()].sort((a, b) => a.localeCompare(b))]
}

/** Date windows for one big place: month by month for the next 6 months, then 3 months at a time (pure). */
export function dateWindows(from: string, to: string): Array<[string, string]> {
  const out: Array<[string, string]> = []
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  let start = new Date(`${from}T00:00:00Z`)
  const end = new Date(`${to}T00:00:00Z`)
  let i = 0
  while (start <= end) {
    const next = new Date(start)
    next.setUTCMonth(next.getUTCMonth() + (i < 6 ? 1 : 3))
    const last = new Date(next.getTime() - 86_400_000)
    out.push([iso(start), iso(last < end ? last : end)])
    start = next; i++
  }
  return out
}

