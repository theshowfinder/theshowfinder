// Tourism listings that give only the town as the venue (23 Dec 2026, Geoff: The Old Vol in Caythorpe and The Anchor in
// Gunthorpe were shown at a Nottingham city-centre restaurant's address). Every such listing was filed under one venue
// called "Nottingham", and that venue carried the first listing's address. Now:
//  • a venue name that is just the town is never given an address, postcode or position;
//  • the real venue is taken from the title when it names one ("... at The Old Vol", "... at The Anchor").
// Pure module for node --test.

const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** The venue name is only a town or county ("Nottingham", "MANCHESTER", "Nottingham, Nottinghamshire"). */
export function isTownOnlyVenue(venueName: string | null | undefined, city: string | null | undefined, extraTowns: string[] = []): boolean {
  const v = norm(venueName).replace(/\b(city centre|town centre|uk|england|scotland|wales)\b/g, '').trim()
  if (!v) return true
  const towns = [city, ...extraTowns].map(norm).filter(Boolean)
  return towns.some(t => v === t || v === `${t} ${t}shire` || v.split(' ').every(w => t.split(' ').includes(w) || w.endsWith('shire')))
}

/** The venue a title names after "at": "Christmas Eve Kids Party Night at The Anchor" -> "The Anchor". */
export function venueFromTitle(title: string): string | null {
  const m = title.match(/\b(?:at|@)\s+((?:the\s+)?[A-Z][\w'’&.-]*(?:\s+(?:[A-Z][\w'’&.-]*|of|and|&|on|the))*)\s*$/)
  if (!m) return null
  const name = m[1].replace(/\s+(?:of|and|&|on|the)$/i, '').trim()
  return name.length >= 4 && name.split(/\s+/).length <= 6 ? name : null
}
