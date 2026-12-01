// "Paste your link and we'll fill it in" on List your event (Chris, 1 Dec 2026). The organiser pastes the page where
// their event already is (Eventbrite, Skiddle, Ticket Tailor, their own site...) and we read the details that page
// publishes for search engines: schema.org Event data (JSON-LD), then Open Graph tags as a fallback. They check
// everything before it is saved. Pure module (no '@/' imports) for node --test.

export interface ImportedEvent {
  title?: string
  date?: string          // YYYY-MM-DD, UK local
  time?: string          // HH:MM, UK local
  venueName?: string
  city?: string
  postcode?: string
  description?: string
  imageUrl?: string
  priceFrom?: string     // "12.50"
  ticketUrl: string
}

const EVENT_TYPE = /(^|[^a-z])(event|musicevent|comedyevent|theaterevent|danceevent|festival|socialevent|sportsevent|childrensevent|educationevent|exhibitionevent|foodevent|literaryevent|screeningevent|visualartsevent)$/i
const UK_POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i

const decode = (s: string) => s
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
const clean = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined
  const t = decode(v.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
  return t ? t.slice(0, max) : undefined
}
const typesOf = (o: Record<string, unknown>): string[] => (Array.isArray(o['@type']) ? o['@type'] : [o['@type']]).filter((t): t is string => typeof t === 'string')

/** Every JSON-LD object on the page, flattened (arrays and @graph). Broken blocks are skipped. */
export function jsonLdObjects(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  const walk = (v: unknown) => {
    if (Array.isArray(v)) { v.forEach(walk); return }
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>
      out.push(o)
      if (Array.isArray(o['@graph'])) o['@graph'].forEach(walk)
    }
  }
  for (const m of html.matchAll(re)) {
    try { walk(JSON.parse(m[1].trim())) } catch { /* not valid JSON: ignore */ }
  }
  return out
}

function meta(html: string, key: string): string | undefined {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key.replace(/[.:]/g, '\\$&')}["'][^>]*>`, 'i')
  const tag = html.match(re)?.[0]
  const content = tag?.match(/content=["']([^"']*)["']/i)?.[1]
  return content ? decode(content).trim() || undefined : undefined
}

/** An ISO start date in UK local time: "2027-03-05T19:30:00Z" -> { date: '2027-03-05', time: '19:30' }. */
export function ukDateTime(iso: string): { date?: string; time?: string } {
  const plain = iso.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?/)
  if (!plain) return {}
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(iso.trim())
  if (!hasZone || !plain[2]) return { date: plain[1], time: plain[2] ? `${plain[2]}:${plain[3]}` : undefined }
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return { date: plain[1] }
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? ''
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` }
}

function firstImage(v: unknown): string | undefined {
  if (typeof v === 'string') return v
  if (Array.isArray(v)) return firstImage(v[0])
  if (v && typeof v === 'object') return firstImage((v as Record<string, unknown>).url ?? (v as Record<string, unknown>).contentUrl)
  return undefined
}

function lowestPrice(offers: unknown): string | undefined {
  const list = (Array.isArray(offers) ? offers : [offers]).filter(o => o && typeof o === 'object') as Record<string, unknown>[]
  const prices: number[] = []
  for (const o of list) {
    for (const k of ['lowPrice', 'price']) {
      const n = Number(String(o[k] ?? '').replace(/[£,\s]/g, ''))
      if (String(o[k] ?? '').trim() !== '' && Number.isFinite(n) && n >= 0) prices.push(n)
    }
  }
  if (!prices.length) return undefined
  const min = Math.min(...prices)
  return min === Math.round(min) ? String(min) : min.toFixed(2)
}

const absolute = (u: string | undefined, base: string): string | undefined => {
  if (!u) return undefined
  try { const x = new URL(u, base); return /^https?:$/.test(x.protocol) ? x.toString() : undefined } catch { return undefined }
}

/** Read what we can from an event page. Anything not found is left out, for the organiser to fill in. */
export function parseEventPage(html: string, pageUrl: string): ImportedEvent {
  const ev = jsonLdObjects(html).find(o => typesOf(o).some(t => EVENT_TYPE.test(t)))
  const out: ImportedEvent = { ticketUrl: pageUrl }
  if (ev) {
    out.title = clean(ev.name, 120)
    if (typeof ev.startDate === 'string') Object.assign(out, ukDateTime(ev.startDate))
    const loc = (Array.isArray(ev.location) ? ev.location[0] : ev.location) as Record<string, unknown> | undefined
    if (loc && typeof loc === 'object') {
      out.venueName = clean(loc.name, 100)
      const addr = loc.address
      if (typeof addr === 'string') {
        out.postcode = addr.match(UK_POSTCODE) ? `${addr.match(UK_POSTCODE)![1]} ${addr.match(UK_POSTCODE)![2]}`.toUpperCase() : undefined
      } else if (addr && typeof addr === 'object') {
        const a = addr as Record<string, unknown>
        out.city = clean(a.addressLocality, 60)
        const pc = (typeof a.postalCode === 'string' ? a.postalCode.match(UK_POSTCODE) : null) ?? JSON.stringify(a).match(UK_POSTCODE)
        if (pc) out.postcode = `${pc[1]} ${pc[2]}`.toUpperCase()
      }
    }
    out.description = clean(ev.description, 1200)
    out.imageUrl = absolute(firstImage(ev.image), pageUrl)
    out.priceFrom = lowestPrice(ev.offers)
  }
  out.title ??= clean(meta(html, 'og:title') ?? html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1], 120)
  out.description ??= clean(meta(html, 'og:description') ?? meta(html, 'description'), 1200)
  out.imageUrl ??= absolute(meta(html, 'og:image'), pageUrl)
  for (const k of Object.keys(out) as (keyof ImportedEvent)[]) if (out[k] === undefined) delete out[k]
  return out
}

/** How many of the main fields we found (shown as "We filled in 6 things: check them"). */
export const importedCount = (e: ImportedEvent) =>
  (['title', 'date', 'time', 'venueName', 'city', 'postcode', 'description', 'imageUrl', 'priceFrom'] as const).filter(k => e[k]).length

/** A link worth trying: http(s), a real-looking host, no logins or local addresses. */
export function importableUrl(raw: string): URL | null {
  let u: URL
  try { u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`) } catch { return null }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null
  const h = u.hostname.toLowerCase()
  if (!h.includes('.') || h.endsWith('.local') || h.endsWith('.internal') || h === 'localhost') return null
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.startsWith('[')) return null
  if (u.port && !['80', '443'].includes(u.port)) return null
  return u
}

/** Private, loopback and link-local addresses (after DNS lookup): never fetched. */
export function isPrivateAddress(ip: string): boolean {
  if (ip.includes(':')) {
    const v6 = ip.toLowerCase()
    if (v6 === '::1' || v6 === '::' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80')) return true
    const mapped = v6.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    return mapped ? isPrivateAddress(mapped[1]) : false
  }
  const [a, b] = ip.split('.').map(Number)
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
}
