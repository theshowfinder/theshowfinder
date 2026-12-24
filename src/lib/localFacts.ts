// Two checks on listings that reach us from council / tourist-board sites (24 Dec 2026, Siegfried's local-events
// check). Pure, so each rule is tested (localFacts.test.ts); the facts check (steps 10 and 11) runs them.
import { extractEventsJsonLd, startDateToIso, isUkMidnight, normaliseTitle } from './localEventParsing.ts'

const ukDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(iso))
const words = (t: string) => new Set(normaliseTitle(t).split(' ').filter(w => w.length > 2))

/**
 * Date-only listings (the source gave a day, no time; ~1,650 upcoming): the start time from the booking page the
 * listing links to, when that page states it in schema.org Event markup for the same show on the same UK day.
 * Returns a UTC ISO start, or null. Never guesses: no markup, another day, no time, or two different times -> null.
 */
export function timeFromBookingPage(html: string, title: string, day: string): string | null {
  const want = words(title)
  const starts = new Set<string>()
  for (const e of extractEventsJsonLd(html)) {
    const iso = startDateToIso(e.startDate)
    if (!iso || isUkMidnight(iso) || ukDay(iso) !== day) continue
    const name = words(String(e.name ?? ''))
    const shared = [...want].filter(w => name.has(w)).length
    if (want.size && shared < Math.min(2, want.size)) continue
    starts.add(iso)
  }
  return starts.size === 1 ? [...starts][0] : null
}

/** Production subtitles a description quotes: PAW Patrol Live! “The Great Pirate Adventure.” -> ["The Great Pirate Adventure"]. */
export function quotedSubtitles(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(/[“"]([^”"]{4,60}?)[.,!]?[”"]/g)) {
    const s = m[1].trim().replace(/[.,!]+$/, '')
    if (/^[A-Z0-9]/.test(s) && s.split(/\s+/).length <= 8 && !/[.?!]\s/.test(s)) out.add(s)   // a title, not a quoted sentence
  }
  return [...out]
}

/**
 * A local listing whose description describes a different production from the one on sale: it quotes a subtitle,
 * and the ticket sellers list the same act this season only under a different subtitle (PAW Patrol Live!, Birmingham,
 * 3 Jan 2027: the tourist board describes "The Great Pirate Adventure"; Ticketmaster sells "Paw Patrol Live! Heroes
 * Unite"). Returns the stale subtitle, or null when nothing conflicts or a seller also uses that subtitle.
 */
export function staleSubtitle(description: string, localTitle: string, sellerTitles: string[]): string | null {
  // Only a subtitle written straight after the act's own name counts as the production's name
  // ("PAW Patrol Live! “The Great Pirate Adventure.”"), not any quoted phrase in the text.
  const actRaw = localTitle.replace(/[!?.]+$/, '').trim()
  const escaped = actRaw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const quoted = quotedSubtitles(description).filter(q => new RegExp(`${escaped}[!?.,:]?\\s*[“"]\\s*${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(description))
  if (!quoted.length) return null
  const act = normaliseTitle(localTitle)
  if (!act) return null
  const GENERIC = /^(pantomime|panto|venue premium|premium|vip|hospitality|matinee|evening|relaxed|relaxed performance|bsl|captioned|audio described|parking|package|tickets?|live|tour|uk tour|\d{4})( tickets?| performance| package| experience)?$/
  // The seller must be selling THIS act with a subtitle after a break ("Paw Patrol Live! Heroes Unite",
  // "Act: Subtitle", "Act - Subtitle"), not another name that starts with the same word ("Brothers In Band").
  const sameAct = new RegExp(`^\\s*${escaped}\\s*[!:–—-]`, 'i')
  const sellerSubs = sellerTitles
    .filter(t => sameAct.test(t))
    .map(t => normaliseTitle(t))
    .filter(t => t.startsWith(act) && t.length > act.length + 2)
    .map(t => t.slice(act.length).trim())
    .filter(t => !GENERIC.test(t))
  if (!sellerSubs.length) return null
  for (const q of quoted) {
    const nq = normaliseTitle(q)
    if (!nq || normaliseTitle(localTitle).includes(nq)) continue
    if (sellerSubs.some(s => s.includes(nq) || nq.includes(s))) return null
    return q
  }
  return null
}
