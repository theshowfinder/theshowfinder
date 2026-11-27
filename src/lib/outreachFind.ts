// Pure helpers for the automatic prospect finder (cron outreach-find): reading a business's own website for a
// contact email and its company details. No network here, so it is unit-tested.

// Anywhere in the name: "thgdpr@", "dataprotection@", "group-privacy@" are legal inboxes, never for a sales email.
const BAD_ANYWHERE = /gdpr|privacy|data\.?protection|dpo\b|unsubscribe|no-?reply|donotreply|recruit|careers/i
// 27 Nov 2026: marketing@, sales@, press@, media@ and pr@ are no longer excluded: for an advertising pitch they are the
// right team (Chris: "emails sometimes aren't going to the right place").
const BAD_LOCAL = /^(no-?reply|donotreply|privacy|dpo|gddata|careers?|jobs?|recruit\w*|pr|accounts?|invoices?|finance|payroll|hr|legal|complaints|webmaster|admin|support|abuse|newsletter|unsubscribe|test|example|name|email|your|user|shop|store|feedback|vouchers?|gifts?|giftcards?|orders?|deliver\w*|people|news|membersupport|members|faqs?|website|web|it|tech)$/i
// Place names that, in a chain's inbox ("yorkbookings@"), mean another branch.
const PLACES = ['aberdeen', 'ancoats', 'bath', 'belfast', 'birmingham', 'blackpool', 'bournemouth', 'bradford', 'brighton', 'bristol', 'brixton', 'cambridge', 'camden', 'canarywharf', 'cardiff', 'chester', 'clapham', 'covent', 'coventry', 'derby', 'dublin', 'edinburgh', 'exeter', 'glasgow', 'harrogate', 'hull', 'ipswich', 'islington', 'kingscross', 'leeds', 'leicester', 'liverpool', 'london', 'manchester', 'middlesbrough', 'miltonkeynes', 'newcastle', 'northernquarter', 'norwich', 'nottingham', 'oxford', 'plymouth', 'portsmouth', 'reading', 'scarborough', 'sheffield', 'shoreditch', 'soho', 'southampton', 'spinningfields', 'stokeontrent', 'sunderland', 'swansea', 'wolverhampton', 'york']
const FREE_MAIL = /^(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|aol|btinternet|btconnect|talktalk|sky|virginmedia|ntlworld)\.(com|co\.uk|net)$/
// Who should get an advertising email, best first (27 Nov 2026). Bookings, reservations, front desk, guest services,
// HR and accounts are never used: whoever reads them can't say yes to advertising.
const ROLE_MARKETING = /marketing|partnership|partners?\b|collab|advertis|press|media|\bpr\b|brand|commercial|sales/i
const ROLE_GENERAL = /^(info|hello|enquir\w*|contact|general|hi|office|team|mail|hey|ask)$/i
const ROLE_OWNER = /^(manager|managers|gm|owner|owners|director)$/i
const LABEL_NEVER = /reservation|booking|\brooms?\b|people\s*(&|and)\s*culture|human resources|\bhr\b|careers|recruit|\bjobs?\b|accounts|invoic|guest (experience|services|relations)|lost property|complaint|website by|designed by|powered by|web design/i

/** Cloudflare hides emails as data-cfemail="hex"; this turns them back into addresses. */
export function decodeCfEmail(hex: string): string {
  const key = parseInt(hex.slice(0, 2), 16)
  let out = ''
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key)
  return out
}

export function extractEmails(html: string): string[] {
  const found = new Set<string>()
  for (const m of html.matchAll(/data-cfemail="([0-9a-f]+)"/gi)) found.add(decodeCfEmail(m[1]).toLowerCase())
  // 26 Nov 2026: "%20admin@…" (a mailto with an encoded space) was emailed and bounced: decode, trim, and never allow % in an address.
  for (const m of html.matchAll(/mailto:([^"'?\s>]+)/gi)) { try { found.add(decodeURIComponent(m[1]).trim().toLowerCase()) } catch { /* bad encoding */ } }
  for (const m of html.replace(/%[0-9a-f]{2}/gi, ' ').matchAll(/[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi)) found.add(m[0].toLowerCase())
  return [...found].filter(e => /^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e) && !/\.(png|jpe?g|gif|webp|svg|css|js)$/.test(e)
    && !/(sentry|wixpress|example\.|domain\.|email\.com$|yourdomain|godaddy|squarespace|shopify)/.test(e))
}

const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' } }
const rootOf = (host: string) => host.split('.').slice(-3).join('.').replace(/^[^.]+\.(?=[^.]+\.(co|org|ltd|plc)\.uk$)/, '')

/** The words just before each address on the page ("Sales Team Email:", "Group Reservations"), lower-cased. Takes
 *  the page HTML: an address that is only in a mailto link is written out where the link is, so it has a label too. */
export function emailContexts(html: string, emails: string[]): Map<string, string> {
  const t = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<a\b[^>]*href="mailto:([^"?]+)[^"]*"[^>]*>/gi, (_, m) => { try { return ` ${decodeURIComponent(m)} ` } catch { return ` ${m} ` } })
    .replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').toLowerCase()
  const out = new Map<string, string>()
  for (const e of emails) {
    const labels: string[] = []
    let at = t.indexOf(e)
    while (at !== -1 && labels.length < 3) { labels.push(t.slice(Math.max(0, at - 90), at)); at = t.indexOf(e, at + e.length) }
    if (labels.length) out.set(e, labels.join(' | '))
  }
  return out
}

/**
 * The best address for an ADVERTISING pitch (27 Nov 2026): marketing / partnerships / sales first, then the general
 * inbox, then a manager or owner, then anyone else. Uses the label printed next to each address on the site when
 * there is one (from emailContexts). Bookings, reservations, front desk, guest services, HR and accounts inboxes
 * are never chosen. Addresses must be on the business's own domain, except a marketing/sales/partnerships address
 * the site itself labels as such (a hotel group's central team, e.g. uksales@rchmail.com on 100princes-street.com).
 * For a chain, this city's address if there is one, and never another city's. Null when there is none.
 */
export function pickEmail(emails: string[], website: string, city: string, osmEmail?: string | null, contexts?: Map<string, string>): string | null {
  const site = rootOf(hostOf(website))
  const citySlug = city.toLowerCase().replace(/[^a-z]/g, '')
  const label = (e: string) => contexts?.get(e) ?? ''
  const tier = (e: string) => {
    const l = e.split('@')[0], lab = label(e).slice(-45)
    if (ROLE_MARKETING.test(l) || ROLE_MARKETING.test(lab)) return 0
    if (ROLE_GENERAL.test(l) || /general enquir|enquiries|contact us|get in touch/.test(lab)) return 1
    if (ROLE_OWNER.test(l) || /general manager|owner/.test(lab)) return 2
    if (/^events?$/.test(l)) return 4
    return 3
  }
  const ok = [...new Set([...(osmEmail ? [osmEmail.toLowerCase().trim()] : []), ...emails])].filter(e => {
    const [local, domain] = e.split('@')
    if (!local || !domain || BAD_LOCAL.test(local) || BAD_ANYWHERE.test(local)) return false
    if (BOOKING_INBOX.test(local) || LABEL_NEVER.test(label(e).slice(-45))) return false
    const ownDomain = Boolean(site && (domain === site || domain.endsWith('.' + site) || site.endsWith(domain)))
    // 26 Nov 2026: the OpenStreetMap address used to be taken on trust whatever its domain, and was often stale or
    // another business's (Brunel Raj's was a jewellery shop's). Now it must be on the business's own web domain, or a
    // personal mailbox (gmail etc.) that a small business owner put on the map themselves.
    if (osmEmail && e === osmEmail.toLowerCase().trim()) return ownDomain || FREE_MAIL.test(domain)
    if (ownDomain) return true
    // Another domain only for a central marketing / sales / partnerships team the site labels as such.
    return Boolean(contexts) && ROLE_MARKETING.test(label(e).slice(-45)) && !FREE_MAIL.test(domain)
  })
  if (ok.length === 0) return null
  // A chain lists every branch: keep this city's addresses if there are any, and never another city's.
  const local = (e: string) => e.split('@')[0].replace(/[^a-z]/g, '')
  const forCity = ok.filter(e => local(e).includes(citySlug))
  const notOtherBranch = ok.filter(e => !PLACES.some(pl => pl !== citySlug && local(e).includes(pl)))
  const pool = forCity.length ? forCity : notOtherBranch
  if (pool.length === 0) return null
  return pool.sort((a, b) => tier(a) - tier(b) || a.length - b.length)[0]
}

// ── Who an ADVERTISING email should never go to (Chris, 20 Nov 2026: "a lot going to emails to book a table") ──
// A table-booking or front-desk inbox is read by whoever takes reservations, not the owner; a big chain, hotel group,
// university, council or cathedral won't buy a local listing from a cold email. Those prospects are skipped.
const BOOKING_INBOX = /(book|reserv|table|dine|dining|stay|reception|front-?desk|frontoffice|groups?$|functions?|part(y|ies)|privatedining|events?$|guest|concierge|host$)/i
const INSTITUTION_DOMAIN = /\.(ac|gov|nhs|sch|police|mod)\.uk$|cathedral|university|council|nationaltrust|english-heritage|church/i
const CHAIN_DOMAINS = new Set([
  'hilton.com', 'accor.com', 'marriott.com', 'ihg.com', 'premierinn.com', 'travelodge.co.uk', 'maldronhotels.com', 'numastays.com',
  'nativeplaces.com', 'doylecollection.com', 'radissonhotels.com', 'bestwestern.co.uk', 'hyatt.com', 'wyndhamhotels.com', 'leonardo-hotels.com',
  'marstons.co.uk', 'fullers.co.uk', 'greeneking.co.uk', 'stonegategroup.co.uk', 'jdwetherspoon.co.uk', 'mbplc.com', 'youngs.co.uk',
  'nandos.co.uk', 'wagamama.com', 'pizzaexpress.com', 'zizzi.co.uk', 'prezzo.co.uk', 'thecosyclub.co.uk', 'cosyclub.co.uk', 'browns-restaurants.co.uk',
  'allbarone.co.uk', 'revolution-bars.co.uk', 'brewdog.com', 'thealchemist.uk.com', 'turtlebay.co.uk', 'bills-website.co.uk', 'gourmetburgerkitchen.com',
])

/** Why an address is wrong for an advertising pitch, or null when it's fine. */
export function advertEmailProblem(email: string): string | null {
  const [local = '', domain = ''] = email.toLowerCase().split('@')
  if (BOOKING_INBOX.test(local)) return 'booking inbox'
  if (INSTITUTION_DOMAIN.test(domain)) return 'institution'
  if (CHAIN_DOMAINS.has(domain) || [...CHAIN_DOMAINS].some(d => domain.endsWith('.' + d))) return 'big chain'
  return null
}

/** Company numbers written on the site ("Company No. 08651758", "Registered in Scotland SC123456"). */
export function extractCompanyNumbers(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(/(?:company|registration|registered|reg\.?)\s*(?:no\.?|number|num\.?|#)?\s*(?:in\s+(?:england(?:\s*(?:&|and)\s*wales)?|scotland|northern\s+ireland|wales)\s*)?(?:no\.?|number|with\s+(?:company\s+)?number)?\s*[:.\-]?\s*((?:SC|NI|OC|SO|NC|R0)?\s?\d{5,8})\b/gi)) {
    const raw = m[1].replace(/\s/g, '').toUpperCase()
    const prefix = raw.match(/^[A-Z]+/)?.[0] ?? ''
    const digits = raw.slice(prefix.length)
    out.add(prefix ? prefix + digits.padStart(8 - prefix.length, '0') : digits.padStart(8, '0'))
  }
  return [...out]
}

/** Company names written on the site ("© 2026 Rudy's Pizza Limited", "We are Dishoom Limited"). */
export function extractCompanyNames(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(/([A-Z0-9][A-Za-z0-9&'’.\- ]{1,60}?\s(?:Limited|LIMITED|Ltd\.?|LTD\.?|LLP|PLC|plc))(?![A-Za-z])/g)) {
    let name = m[1].replace(/^.*?(?:©|copyright|\b\d{4}\b|we are|operated by|trading name of|owned by|part of|registered to)\s*/i, '').trim()
    name = name.replace(/^(the\s+)?(website|site|this site)\s+(of|by)\s+/i, '').trim()
    if (name.split(/\s+/).length < 2 || name.length > 60) continue
    if (/^(company|private|a|our|by|registered|all)\b/i.test(name)) continue
    out.add(name)
  }
  return [...out].slice(0, 5)
}

/** "Rudy's Pizza Ltd." and "RUDY'S PIZZA LIMITED" compare equal. */
export function normCompanyName(name: string): string {
  return name.toLowerCase().replace(/[’']/g, '').replace(/&/g, ' and ').replace(/\b(limited|ltd)\b\.?/g, 'ltd').replace(/[^a-z0-9]+/g, ' ').trim()
}

/** Companies House company types that are companies (not sole traders/partnerships), so PECR lets us email them. */
export const CORPORATE_TYPES = new Set(['ltd', 'plc', 'llp', 'private-limited-guarant-nsc', 'private-limited-guarant-nsc-limited-exemption', 'private-limited-shares-section-30-exemption', 'private-unlimited', 'scottish-partnership'])
export const isEmailableCompany = (c: { company_status?: string; type?: string } | null | undefined) =>
  Boolean(c && c.company_status === 'active' && c.type && CORPORATE_TYPES.has(c.type) && c.type !== 'scottish-partnership')

export function categoryFromOsm(tags: Record<string, string>): string {
  if (tags.tourism === 'hotel') return 'Hotel'
  if (tags.amenity === 'pub') return 'Pub'
  if (tags.amenity === 'bar') return 'Bar'
  if (tags.amenity === 'cafe') return 'Cafe'
  return 'Restaurant'
}

export function walkLabel(metres: number, venue: string): string {
  return `${Math.max(1, Math.round(metres / 80))} min walk from ${venue}`
}

export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000, rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Same-site links worth reading for an email or company details (contact, privacy, terms, legal). */
export function usefulLinks(html: string, baseUrl: string): string[] {
  const base = (() => { try { return new URL(baseUrl) } catch { return null } })()
  if (!base) return []
  const out: string[] = []
  for (const m of html.matchAll(/href="([^"#]+)"/gi)) {
    if (!/contact|privacy|terms|legal|about|imprint|cookie/i.test(m[1])) continue
    try {
      const u = new URL(m[1], base)
      if (u.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) continue
      const s = u.toString().split('#')[0]
      if (!out.includes(s)) out.push(s)
    } catch { /* skip */ }
  }
  // contact and privacy pages first: that is where the inbox and the legal entity usually are
  const rank = (s: string) => /contact/i.test(s) ? 0 : /privacy/i.test(s) ? 1 : /terms|legal/i.test(s) ? 2 : 3
  return out.sort((a, b) => rank(a) - rank(b)).slice(0, 3)
}
