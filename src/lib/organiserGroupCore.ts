// One organiser can list from more than one account (Ulster Orchestra, 3 Dec 2026: events from hannah.mcmurray@ and
// info@ulsterorchestra.com, same website). Accounts that share a website domain are one organiser on the site: one
// page, one "More from" list. Pure module (no '@/' imports) for node --test.

// Hosts that many unrelated organisers put as their "website": never used to join accounts.
const SHARED_HOSTS = [
  'facebook.com', 'fb.com', 'fb.me', 'instagram.com', 'linktr.ee', 'linkin.bio', 'tiktok.com', 'x.com', 'twitter.com',
  'eventbrite.co.uk', 'eventbrite.com', 'skiddle.com', 'fatsoma.com', 'ticketsource.co.uk', 'tickettailor.com',
  'ticketmaster.co.uk', 'seetickets.com', 'dice.fm', 'designmynight.com', 'google.com', 'sites.google.com', 'gmail.com',
  'wixsite.com', 'wix.com', 'squarespace.com', 'wordpress.com', 'blogspot.com', 'carrd.co', 'bio.link', 'theshowfinder.com',
]

/** The website's registrable-looking host, lower case without www. Null for empty, unparsable or shared hosts. */
export function organiserDomain(website: string | null | undefined): string | null {
  const raw = (website ?? '').trim()
  if (!raw) return null
  let host: string
  try { host = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase() } catch { return null }
  host = host.replace(/^www\./, '').replace(/\.$/, '')
  if (!host.includes('.')) return null
  if (SHARED_HOSTS.some(s => host === s || host.endsWith(`.${s}`))) return null
  return host
}

/** "Ulster oRCHESTRA" → "Ulster Orchestra"; leaves deliberate styling alone ("DJ Shadow", "iSing", "KOKO"). */
export function tidyOrganiserName(name: string | null | undefined): string {
  const n = (name ?? '').trim().replace(/\s+/g, ' ')
  if (!n) return ''
  const words = n.split(' ')
  // A word that is lower-case then upper-case inside it ("oRCHESTRA") is a caps-lock slip.
  const slipped = words.some(w => /^[a-z][A-Z]{2,}/.test(w))
  const allLower = n === n.toLowerCase() && /[a-z]/.test(n)
  if (!slipped && !allLower) return n
  return words.map(w => w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w).join(' ')
}

export interface OrganiserLite { id: string; name: string; slug: string; website: string | null }

/** The accounts of `seed` that form one organiser: same website domain, or just itself. */
export function groupOrganisers(seed: OrganiserLite, candidates: OrganiserLite[]): OrganiserLite[] {
  const d = organiserDomain(seed.website)
  if (!d) return [seed]
  const same = candidates.filter(c => c.id !== seed.id && organiserDomain(c.website) === d)
  return [seed, ...same]
}

/** Which account speaks for the group: most upcoming events, then the oldest slug (stable). */
export function pickPrimary(group: OrganiserLite[], upcomingByOrganiser: Record<string, number>): OrganiserLite {
  return [...group].sort((a, b) => (upcomingByOrganiser[b.id] ?? 0) - (upcomingByOrganiser[a.id] ?? 0) || a.slug.localeCompare(b.slug))[0]
}
