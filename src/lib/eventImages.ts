import type { EventCategory } from '@/lib/types/database'

const GENERIC_IMAGE = 'https://www.theshowfinder.com/og-image.png'

const FALLBACKS: Record<EventCategory, string> = {
  concert: '/event-fallbacks/concert.webp',
  theatre: '/event-fallbacks/theatre.webp',
  comedy: '/event-fallbacks/comedy.webp',
  sports: '/event-fallbacks/sports.webp',
  family: '/event-fallbacks/family.webp',
  local: '/event-fallbacks/family.webp',
}

const SPORTS_TERMS = /\b(football|soccer|fc|vs\.?|versus|match|fixture|united|rovers?|wanderers?|rangers?|hotspur|derby county|stoke city|arsenal|chelsea|liverpool|leeds|cricket|rugby|boxing(?! day)|wrestling|tennis|golf|darts|snooker|sport|race|racing|grand prix|motorsport|ice hockey|hockey)\b/i
const COMEDY_TERMS = /\b(comedy|comedian|stand[- ]?up|comic|laughs?|funny|humour|humor)\b/i
const THEATRE_TERMS = /\b(theatre|theater|musical|opera|ballet|play|drama|pantomime|west end)\b/i
const FAMILY_TERMS = /\b(family|kids?|children|disney|cbeebies|paw patrol|circus|magic|dinosaur|ice skating show)\b/i
// Words that make a "circus" or "magic" night an adult show, not a family one ("The Circus Of Fools", queer cabaret).
const ADULT_TERMS = /\b(adults?|adult only|18\+|over 18s?|burlesque|cabaret|drag|\w*queer|lesbian|lgbtq?|after dark|xxx)\b/i

// Our own pictures for football clubs: passionate supporters in the club's colours holding scarves with the
// club's name (original artwork, no crests or logos). Used for the club's home fixtures ("Burnley FC vs Stoke
// City") and its artist page instead of a stock/feed image. Add a club with one line plus its image in
// public/event-fallbacks/teams/. `name` is a regex fragment for the club's name as it appears in titles.
const TEAMS: Array<{ name: string; image: string }> = [
  { name: 'derby county', image: 'derby-county' },
  { name: 'burnley', image: 'burnley' },
  { name: 'portsmouth', image: 'portsmouth' },
  { name: 'wigan athletic', image: 'wigan-athletic' },
  { name: 'blackburn rovers', image: 'blackburn-rovers' },
  { name: 'bradford city', image: 'bradford-city' },
  { name: 'chesterfield', image: 'chesterfield' },
  { name: 'blackpool', image: 'blackpool' },
  { name: 'luton town', image: 'luton-town' },
  { name: 'motherwell', image: 'motherwell' },
  { name: 'crystal palace', image: 'crystal-palace' },
  { name: 'barnsley', image: 'barnsley' },
  { name: 'notts county', image: 'notts-county' },
  { name: 'qpr|queens park rangers', image: 'queens-park-rangers' },
  { name: 'lincoln city', image: 'lincoln-city' },
  { name: 'bristol rovers', image: 'bristol-rovers' },
  { name: 'bromley', image: 'bromley' },
  { name: 'celtic', image: 'celtic' },
  { name: 'birmingham city', image: 'birmingham-city' },
  { name: 'west ham( united)?', image: 'west-ham-united' },
  { name: 'tottenham( hotspur)?', image: 'tottenham-hotspur' },
  { name: 'everton', image: 'everton' },
  { name: 'nottingham forest', image: 'nottingham-forest' },
]

// "Derby County", "Derby County FC", "Burnley FC Women" (the club, optionally FC/AFC and a women's side).
const CLUB_SUFFIX = '(?:\\s+(?:fc|afc))?(?:\\s+(?:women|ladies|lionesses))?'
const TEAM_PATTERNS = TEAMS.map(t => ({
  // a home fixture: the title starts with the club and then "vs"/"v"
  fixture: new RegExp(`^(?:${t.name})${CLUB_SUFFIX}\\s+(?:vs\\.?|v)\\s`, 'i'),
  // the club's own artist page
  club: new RegExp(`^(?:${t.name})${CLUB_SUFFIX}$`, 'i'),
  path: `/event-fallbacks/teams/${t.image}.jpg`,
}))

/** Our picture for a club's home fixture title ("Derby County vs Stoke City"), or null. */
export function teamFixtureImage(title: string | null | undefined): string | null {
  if (!title) return null
  const t = title.trim()
  return TEAM_PATTERNS.find(p => p.fixture.test(t))?.path ?? null
}

/** Our picture for a club's artist page ("Derby County FC"), or null. */
export function teamImageFor(name: string | null | undefined): string | null {
  if (!name) return null
  const n = name.trim()
  return TEAM_PATTERNS.find(p => p.club.test(n))?.path ?? null
}

/** An artist's picture, with our own image winning for clubs we have artwork for. */
export function artistPhotoUrl(name: string | null | undefined, imageUrl: string | null | undefined): string | null {
  return teamImageFor(name) ?? imageUrl ?? null
}

export function inferEventCategory(title: string, category: EventCategory = 'concert'): EventCategory {
  if (THEATRE_TERMS.test(title)) return 'theatre'
  if (COMEDY_TERMS.test(title)) return 'comedy'
  if (FAMILY_TERMS.test(title) && !ADULT_TERMS.test(title)) return 'family'
  if (SPORTS_TERMS.test(title)) return 'sports'
  return category
}

export function fallbackEventImage(category: EventCategory, title = ''): string {
  return FALLBACKS[inferEventCategory(title, category)] ?? FALLBACKS.concert
}

// Sites that refuse an image when the browser says it was asked for by another site (hotlink protection): the
// Stephen Joseph Theatre answers 403 to any request with our Referer. These go through our own image optimiser,
// which fetches them server-side (no Referer) and caches the result. The host must also be in next.config images.
const HOTLINK_BLOCKED_HOSTS = new Set(['sjt.uk.com'])

/** The URL a browser should load for a stored image: as-is, or via /_next/image when its host blocks hotlinking. */
export function displayImageUrl(url: string): string {
  try {
    if (HOTLINK_BLOCKED_HOSTS.has(new URL(url).hostname)) return `/_next/image?url=${encodeURIComponent(url)}&w=1080&q=75`
  } catch { /* not an absolute URL: leave it */ }
  return url
}

export function eventImageUrl(imageUrl: string | null | undefined, category: EventCategory, title = ''): string {
  const team = teamFixtureImage(title)
  if (team) return team
  if (imageUrl && imageUrl !== GENERIC_IMAGE && !imageUrl.endsWith('/og-image.png')) return displayImageUrl(imageUrl)
  return fallbackEventImage(category, title)
}

export function isGenericEventImage(imageUrl: string | null | undefined): boolean {
  return !imageUrl || imageUrl === GENERIC_IMAGE || imageUrl.endsWith('/og-image.png')
}

// Ticketmaster stores each picture in several sizes under the same name. Most of ours are the
// 1024px "TABLET_LANDSCAPE" (or 2048px "_LARGE") file; the 640px "RETINA_PORTRAIT" one is about
// half the download and still sharp in a list card. Only for the short landscape list cards:
// tall picture tiles and event-page heroes keep the big file.
const TM_BIG_16_9 = /^(https:\/\/s1\.ticketm\.net\/dam\/[a-z]\/[0-9a-f]{3}\/[0-9a-f-]{36})_TABLET_LANDSCAPE(?:_LARGE)?_16_9\.jpg$/
export function cardImageUrl(url: string): string {
  const m = TM_BIG_16_9.exec(url)
  return m ? `${m[1]}_RETINA_PORTRAIT_16_9.jpg` : url
}

/** Ticketmaster's stock category picture (…/dam/c/…): a generic concert or theatre photo, not the act. */
export function isStockTmImage(url: string | null | undefined): boolean {
  return !!url && /ticketm\.net\/dam\/c\//.test(url)
}

/** A StubHub picture, which StubHub's affiliate terms do not let us use (18 Dec 2026). */
export function isStubHubImage(url: string | null | undefined): boolean {
  return !!url && /(stubcloudstatic\.com|ebayimg\.com|stubhub\.)/i.test(url)
}

const ACT_PHOTO = /ticketm\.net\/dam\/a\//
const SHOW_PHOTO = /ticketm\.net\/dam\/e\//

/** The photo for one act from what we hold (fill-event-photos, src/lib/eventPhotos.ts): its own photo, Ticketmaster's
 * act photo on another of its shows, then another show's picture; never the stock one. Pure. */
export function pickActPhoto(artistImage: string | null | undefined, siblingImages: string[]): { url: string; source: 'artist' | 'act' | 'show' } | null {
  if (artistImage && !isStockTmImage(artistImage) && !isStubHubImage(artistImage) && !/og-image\.png$/.test(artistImage)) return { url: artistImage, source: 'artist' }
  const act = siblingImages.find(u => ACT_PHOTO.test(u))
  if (act) return { url: act, source: 'act' }
  const show = siblingImages.find(u => SHOW_PHOTO.test(u))
  if (show) return { url: show, source: 'show' }
  return null
}


/**
 * The real image behind a See Tickets feed thumbnail: the Awin feed wraps it in productserve.com
 * ("...&url=ssl%3Ac.ststat.net%2Fcontent%2F%2FEntImg%2F%2F--322725055-70x70.jpg..."); the file itself is 300x300 on
 * See Tickets' own server. Null for anything else. Pure.
 */
export function seeTicketsFeedImage(awImageUrl: string | null | undefined): string | null {
  if (!awImageUrl) return null
  try {
    const inner = new URL(awImageUrl).searchParams.get('url')
    if (!inner) return null
    const m = /^(?:ssl:)?(?:https?:\/\/)?(c\.ststat\.net\/.+\.(?:jpe?g|png|webp))$/i.exec(inner)
    return m ? `https://${m[1]}` : null
  } catch { return null }
}
