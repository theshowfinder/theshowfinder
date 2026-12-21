// Facts a seller's own listing states that our event row does not carry yet (Chris, 21 Dec 2026: raise every show
// page to the bar with real facts). Read from the See Tickets feed row matched to the event: the second act it names
// (support), an age limit written in the listing, and a doors time. Nothing is invented: a value is kept only when the
// listing says it in so many words. Pure module for node --test.
import { parseDoorsTime } from './doorsTime.ts'

const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim()

function decode(s: string): string {
  return s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&rsquo;|&lsquo;/g, "'").replace(/&quot;/g, '"').replace(/&pound;/g, '£').replace(/\s+/g, ' ').trim()
}

/** The second act the feed names, when it is a different act from the headliner and the show title. */
export function supportFromFeed(title: string, primary: string | null, second: string | null): string | null {
  const s = (second ?? '').trim()
  if (s.length < 2 || s.length > 80) return null
  const n = norm(s), t = norm(title), p = norm(primary)
  if (!n || n === p || t.includes(n) || n.includes(p && p.length > 3 ? p : '\u0000') || (p && p.includes(n))) return null
  if (/\b(tba|tbc|support|guests?|various|dj set)\b/i.test(s) && s.split(/\s+/).length <= 3) return null
  return s
}

/** An age limit the listing states: "This event is 14+ only." or the listing's own sentence about it, quoted. */
export function ageFromListing(description: string | null | undefined): string | null {
  if (!description) return null
  const text = decode(description)
  const plus = text.match(/(?<![£$€\d.,])\b(?:ages?\s+)?(1[0-9]|2[01])\s*\+(?!\d)(?!\s*(?:booking|fees?|vat|p\b))/i)
  if (plus) return `The listing says this event is ${plus[1]}+ only.`
  const m = text.match(/\b(?:over|under)[\s-]+(1[0-9]|2[01])s?\b|\bage\s+(?:restriction|limit)s?\b/i)
  if (!m || m.index === undefined) return null
  // Quote the whole sentence the listing uses, so nothing is lost ("No under 16s in the standing areas").
  const start = text.lastIndexOf('.', m.index) + 1
  const endDot = text.indexOf('.', m.index)
  const sentence = text.slice(start, endDot === -1 ? undefined : endDot + 1).trim()
  if (sentence.length < 6 || sentence.length > 180) return null
  return `The listing says: "${sentence}"`
}

export interface ListingFacts { support?: string; age?: string; doors_time?: string }

export function listingFacts(row: { title: string; start_date: string; primary_artist: string | null; second_artist: string | null; feed_description: string | null }): ListingFacts {
  const out: ListingFacts = {}
  const support = supportFromFeed(row.title, row.primary_artist, row.second_artist)
  if (support) out.support = support
  const age = ageFromListing(row.feed_description)
  if (age) out.age = age
  const doors = row.feed_description ? parseDoorsTime(decode(row.feed_description), row.start_date) : null
  if (doors) out.doors_time = doors
  return out
}
