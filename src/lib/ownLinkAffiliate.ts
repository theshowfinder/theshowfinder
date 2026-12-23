// Organiser / tourism-site links (events.own_ticket_url, info_links) are shown as they were scraped. Some of them
// are really Ticketmaster or See Tickets pages, and some are SOMEONE ELSE'S affiliate links (a tourism board's own
// Impact link for Ticketmaster: 29 Oct 2026, 49 upcoming shows). This sends those through our own /out hop, so the
// visitor reaches the same page and the commission is ours. Everything else is returned unchanged. Pure.
import { outLink } from './affiliate.ts'

const TM_HOST = /(^|\.)ticketmaster\.(co\.uk|ie|com)$/i
const IMPACT_HOST = /(^|\.)(evyy\.net|pxf\.io|tm\d{4}\.net|sjv\.io)$/i

function parse(value: string): URL | null {
  try { const u = new URL(value); return u.protocol === 'http:' || u.protocol === 'https:' ? u : null } catch { return null }
}

// Tracking parameters other affiliates / sites put on a seller's own page (their commission or their stats, never ours).
const FOREIGN_PARAM = /^(aff|affid|awc|sktag|partnerpropertyid|irclickid|irgwc|clickref|utm[_-].*)$/i

/**
 * The plain page behind a link scraped from a council / tourism feed, with other sites' affiliate wrapping and tracking
 * taken off (15 Dec 2026 audit: ~210 upcoming shows carried other sites' Impact, Partnerize, Awin, aff= or sktag links,
 * e.g. Fever via fever.pxf.io/c/4066575, ATG via prf.hn, Eventbrite ?aff=). Also repairs two URLs glued together
 * ("...event/1F00...https://ticketmaster-uk.pxf.io/..."). Anything it cannot read is returned unchanged. Pure.
 */
export function cleanThirdPartyLink(value: string): string
export function cleanThirdPartyLink(value: string | null | undefined): string | null | undefined
export function cleanThirdPartyLink(value: string | null | undefined): string | null | undefined {
  if (!value) return value
  let raw = value.trim()
  const glued = raw.slice(8).search(/https?:\/\//i)
  if (glued >= 0 && !/[=:]$/.test(raw.slice(0, glued + 8))) raw = raw.slice(0, glued + 8)
  let url = parse(raw)
  if (!url) return value
  for (let hop = 0; hop < 3; hop++) {
    const host = url.hostname.toLowerCase()
    let inner: URL | null = null
    if (IMPACT_HOST.test(host)) inner = parse(url.searchParams.get('u') ?? '')
    else if (/(^|\.)awin1\.com$/.test(host)) inner = parse(url.searchParams.get('ued') ?? url.searchParams.get('p') ?? '')
    else if (host === 'prf.hn') {
      const m = /\/destination:(.+)$/.exec(url.pathname + url.search)
      if (m) { let d = m[1]; try { d = decodeURIComponent(d) } catch { /* keep as is */ } inner = parse(d) }
    }
    if (!inner) break
    url = inner
  }
  for (const key of [...url.searchParams.keys()]) if (FOREIGN_PARAM.test(key)) url.searchParams.delete(key)
  return url.toString()
}

/** The Ticketmaster or See Tickets page a link really points at, with the provider, or null. */
export function sellerPage(value: string | null | undefined): { provider: 'tm' | 'st' | 'ax'; page: string } | null {
  const url = parse(cleanThirdPartyLink(value) ?? '')
  if (!url) return null
  const host = url.hostname.toLowerCase()
  if (TM_HOST.test(host)) return { provider: 'tm', page: url.toString() }
  if (/(^|\.)seetickets\.com$/.test(host)) return { provider: 'st', page: url.toString() }
  // AXS (O2, Utilita Birmingham, BST...): on Impact with us since Dec 2026, wrapped at the /out/ax hop.
  if (/(^|\.)axs\.com$/.test(host)) return { provider: 'ax', page: url.toString() }
  // Another partner's Impact link: the real page is in ?u=
  if (IMPACT_HOST.test(host)) {
    const inner = parse(url.searchParams.get('u') ?? '')
    if (inner && TM_HOST.test(inner.hostname)) return { provider: 'tm', page: inner.toString() }
    return null
  }
  // Another partner's Awin link to See Tickets: the real page is in ?ued=
  if (/(^|\.)awin1\.com$/.test(host)) {
    const inner = parse(url.searchParams.get('ued') ?? '')
    if (inner && /(^|\.)seetickets\.com$/.test(inner.hostname.toLowerCase())) return { provider: 'st', page: inner.toString() }
  }
  return null
}

/** The link to put on the button: our /out hop for Ticketmaster / See Tickets / AXS pages, otherwise the link itself. */
export function monetisedOwnLink(value: string | null, subId?: string): string | null {
  if (!value) return value
  const seller = sellerPage(value)
  return seller ? outLink(seller.provider, seller.page, subId) : cleanThirdPartyLink(value)
}
