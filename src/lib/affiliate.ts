// Impact affiliate tracking for Ticketmaster UK links.
const IMPACT_PARTNER_ID     = '8313471'  // TheShowFinder's Impact media partner ID (new account, 25 Nov 2026; old account was 7328658)
const TICKETMASTER_CAMPAIGN_ID = '2038758'  // Ticketmaster UK ad ID on Impact ("Feed Tracking Link"; old account used 1965662)
const TICKETMASTER_AD_ID    = '24023'    // Ad ID for the Ticketmaster UK campaign

// Wraps a ticketmaster.co.uk destination URL in TheShowFinder's Impact
// affiliate tracking link so click-throughs are attributed correctly.
export function getTicketmasterAffiliateLink(destinationUrl: string, subId?: string): string {
  const encoded = encodeURIComponent(destinationUrl)
  const sub = cleanSubId(subId)
  // subId1 is Impact's free-text tracking field: it comes back on every click
  // and sale in the Impact reports, so commissions can be matched to the page
  // (and show) that earned them.
  return `https://ticketmaster.evyy.net/c/${IMPACT_PARTNER_ID}/${TICKETMASTER_CAMPAIGN_ID}/${TICKETMASTER_AD_ID}?u=${encoded}${sub ? `&subId1=${sub}` : ''}`
}

// The link public pages carry on an affiliate ticket button: our own /out/<provider>
// hop instead of the affiliate network's link, so crawlers and scrapers that follow
// every link on a page never "click" the affiliate link (the route only sends a
// request that looks like a person in a browser through the affiliate link; anything
// else goes to the plain page). Providers: tm Ticketmaster, st See Tickets, gb
// Gigsberg, vg Viagogo, sh StubHub, vs Vivid Seats, ev Eventim. Use `absolute` where
// the link leaves the site (share buttons); on-page buttons use the relative path.
export function outLink(provider: 'tm' | 'st' | 'gb' | 'vg' | 'sh' | 'vs' | 'ev' | 'td' | 'ex' | 'ax', destinationUrl: string, subId?: string, absolute = false): string {
  const sub = cleanSubId(subId)
  const path = `/out/${provider}?u=${encodeURIComponent(destinationUrl)}${sub ? `&s=${sub}` : ''}`
  // v=s marks a link handed to a person (share button, email): see decideProviderOutbound.
  return absolute ? `https://www.theshowfinder.com${path}&v=s` : path
}
export function ticketmasterOutLink(destinationUrl: string, subId?: string, absolute = false): string {
  return outLink('tm', destinationUrl, subId, absolute)
}

// Tracking tags are limited to letters, digits, dash and underscore (so they can
// never break the link or smuggle in extra parameters) and 50 characters.
export function cleanSubId(value: string | null | undefined): string {
  return (value ?? '').replace(/[^A-Za-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 50)
}

// Ticketmaster UK's Impact terms pay 0% on sales during an event's presale and
// the first 24 hours of its general on-sale (1% otherwise). True when a click
// now would be commissionable. Unknown dates count as eligible: the rule only
// applies when we can see the window.
export function isTicketmasterCommissionEligible(
  event: { presale_start?: string | null; public_onsale_start?: string | null; onsale_date?: string | null },
  now: Date = new Date(),
): boolean {
  const generalOnSale = event.public_onsale_start ?? event.onsale_date ?? null
  if (!generalOnSale) return true
  const onSaleMs = new Date(generalOnSale).getTime()
  if (!Number.isFinite(onSaleMs)) return true
  const presaleMs = event.presale_start ? new Date(event.presale_start).getTime() : NaN
  const windowStart = Number.isFinite(presaleMs) && presaleMs < onSaleMs ? presaleMs : onSaleMs
  const windowEnd = onSaleMs + 24 * 60 * 60 * 1000
  const t = now.getTime()
  return !(t >= windowStart && t < windowEnd)
}

// Awin tracking for See Tickets UK links.
const AWIN_PUBLISHER_ID    = '2896631'  // TheShowFinder's Awin publisher ID
const SEE_TICKETS_MERCHANT_ID = '7816'  // See Tickets UK's advertiser ID on Awin

// True for a URL that is already an Awin click-tracking link (awin1.com or a
// subdomain), whether pclick.php from the product feed or cread.php.
export function isAwinTrackingLink(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return host === 'awin1.com' || host.endsWith('.awin1.com')
  } catch {
    return false
  }
}

// Wraps a seetickets.com destination URL in TheShowFinder's Awin affiliate
// tracking link so click-throughs are attributed correctly. Confirmed
// against Awin's own Link Builder tool for the See Tickets UK programme.
export function getSeeTicketsAffiliateLink(destinationUrl: string, subId?: string): string {
  // The See Tickets product feed supplies its own Awin tracking link
  // (aw_deep_link, already carrying our publisher and merchant IDs). Wrapping
  // that in a second cread.php link nests one tracking link inside another,
  // which risks lost attribution. Add the event clickref to the existing link.
  if (isAwinTrackingLink(destinationUrl)) {
    const sub = cleanSubId(subId)
    if (!sub) return destinationUrl
    try {
      const url = new URL(destinationUrl)
      url.searchParams.set('clickref', sub)
      return url.toString()
    } catch {
      return destinationUrl
    }
  }
  const encoded = encodeURIComponent(destinationUrl)
  const sub = cleanSubId(subId)
  // clickref is Awin's free-text tracking field (shown against each transaction).
  return `https://www.awin1.com/cread.php?awinmid=${SEE_TICKETS_MERCHANT_ID}&awinaffid=${AWIN_PUBLISHER_ID}&ued=${encoded}${sub ? `&clickref=${sub}` : ''}`
}

// Generic wrapper for affiliate networks where TheShowFinder only has a
// tracking-link *template* rather than a fixed merchant/publisher ID pair
// (used for Partnerize, and already the pattern for Booking.com/Trainline
// on the city pages). The env var's value is the network's full
// click-tracking URL with `{url}` where the destination should go, e.g.
// VIAGOGO_AFFILIATE_TEMPLATE="https://prf.hn/click/camref:XXXXX/destination:{url}"
// Until that env var is set in Vercel, this returns the plain destination
// link unchanged — no code change or redeploy needed once the real
// template is available, just set the env var.
export function wrapWithEnvTemplate(directUrl: string, envVar: string): string {
  const template = process.env[envVar]
  if (!template) return directUrl
  return template.replace('{url}', encodeURIComponent(directUrl))
}

// Wraps a viagogo.co.uk destination URL in TheShowFinder's Partnerize
// affiliate tracking template, once VIAGOGO_AFFILIATE_TEMPLATE is set in
// Vercel. viagogo's programme is confirmed on Partnerize, not Awin (Awin's
// viagogo programme was never joined on this account). Returns the plain
// link unchanged until the env var is set.
// Theatre Tickets Direct (Awin advertiser 1936, joined 12 Oct 2026): a plain theatreticketsdirect.co.uk show page
// wrapped in our Awin tracking link, the same shape as See Tickets.
const THEATRE_TICKETS_DIRECT_MERCHANT_ID = '1936'
export function getTheatreTicketsDirectAffiliateLink(destinationUrl: string, subId?: string): string {
  const sub = cleanSubId(subId)
  return `https://www.awin1.com/cread.php?awinmid=${THEATRE_TICKETS_DIRECT_MERCHANT_ID}&awinaffid=${AWIN_PUBLISHER_ID}&ued=${encodeURIComponent(destinationUrl)}${sub ? `&clickref=${sub}` : ''}`
}

export function getViagogoAffiliateLink(destinationUrl: string): string {
  return wrapWithEnvTemplate(destinationUrl, 'VIAGOGO_AFFILIATE_TEMPLATE')
}

// Every remaining ticket provider on the site (Eventim, StubHub, Gigsberg,
// Vivid Seats, Eventbrite, Skiddle, Seat Unique) has no confirmed affiliate
// programme yet — these buttons currently send clicks out with zero
// tracking. Wrapping them all in wrapWithEnvTemplate now means the moment
// any one of these programmes is applied for and approved, turning on
// tracking is a single Vercel env var — no further code changes, no more
// buttons quietly leaking untracked clicks.
export function getEventimAffiliateLink(destinationUrl: string): string {
  return wrapWithEnvTemplate(destinationUrl, 'EVENTIM_AFFILIATE_TEMPLATE')
}
export function getStubHubAffiliateLink(destinationUrl: string): string {
  return wrapWithEnvTemplate(destinationUrl, 'STUBHUB_AFFILIATE_TEMPLATE')
}
// Gigsberg tracks affiliates with an `aff` query parameter on its own URLs
// (the links its affiliate API returns already end in ?aff=showfinder), not a
// network redirect, so a template wrapper would be wrong. Every Gigsberg button
// goes through here: a gigsberg.com link without the tag gets it added, one that
// already carries any `aff` value is left exactly as it is (never tagged twice),
// and a link to any other site is returned untouched.
export const GIGSBERG_AFFILIATE_TAG = 'showfinder'
export function getGigsbergAffiliateLink(destinationUrl: string): string {
  let url: URL
  try {
    url = new URL(destinationUrl)
  } catch {
    return destinationUrl
  }
  const host = url.hostname.toLowerCase()
  if (host !== 'gigsberg.com' && !host.endsWith('.gigsberg.com')) return destinationUrl
  if (url.searchParams.has('aff')) return destinationUrl
  url.searchParams.set('aff', GIGSBERG_AFFILIATE_TAG)
  return url.toString()
}
export function getVividSeatsAffiliateLink(destinationUrl: string): string {
  return wrapWithEnvTemplate(destinationUrl, 'VIVIDSEATS_AFFILIATE_TEMPLATE')
}
export function getEventbriteAffiliateLink(destinationUrl: string): string {
  return wrapWithEnvTemplate(destinationUrl, 'EVENTBRITE_AFFILIATE_TEMPLATE')
}
export function getSkiddleAffiliateLink(destinationUrl: string): string {
  return wrapWithEnvTemplate(destinationUrl, 'SKIDDLE_AFFILIATE_TEMPLATE')
}
export function getSeatUniqueAffiliateLink(destinationUrl: string): string {
  return wrapWithEnvTemplate(destinationUrl, 'SEATUNIQUE_AFFILIATE_TEMPLATE')
}

// Expedia Group creator programme (approved 2 Nov 2026). Its link builder's long form: any expedia.co.uk page goes in
// landingPage, the rest identifies our account. Used for "Stay near <venue>" hotel searches on event pages.
const EXPEDIA_CAMREF = '1110lSuIA'
const EXPEDIA_CREATIVEREF = '1011l87747'
const EXPEDIA_ADREF = 'PZqTButl2m'
export function getExpediaAffiliateLink(destinationUrl: string): string {
  return `https://expedia.com/affiliate?siteid=1&landingPage=${encodeURIComponent(destinationUrl)}&camref=${EXPEDIA_CAMREF}&creativeref=${EXPEDIA_CREATIVEREF}&adref=${EXPEDIA_ADREF}`
}

/** An expedia.co.uk hotel search near a venue for the night of a show (UK date, one night, two adults). */
export function expediaHotelSearchUrl(venueName: string, city: string | null, startIso: string): string {
  const ukDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(startIso))
  const next = new Date(`${ukDay}T12:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  const q = new URLSearchParams({
    destination: [venueName, city].filter(Boolean).join(', '),
    startDate: ukDay,
    endDate: next.toISOString().slice(0, 10),
    rooms: '1',
    adults: '2',
  })
  return `https://www.expedia.co.uk/Hotel-Search?${q.toString()}`
}
