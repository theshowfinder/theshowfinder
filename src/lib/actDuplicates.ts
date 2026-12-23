// One act, one show per performance (Geoff, 23 Dec 2026: Jack Whitehall's artist page had 8 stale or duplicate
// listings). Shows made from a resale feed (Gigsberg, StubHub) are titled differently from the primary listing
// ("Jack Whitehall" vs "Jack Whitehall: Bad Influence"), often sit under another name for the venue, and keep the
// date of a tour that has since been rescheduled. The duplicate check (same title, venue and time) can't see them.
// This module finds them by act instead: same headline act, same town. Pure, for node --test.
//
//  - Same day as a primary listing in that town: it is that performance (the nearest start time).
//  - No primary listing that day, but the act's primary listings in that town are all on ONE other day within 75
//    days, at the same venue: probably rescheduled with the resale feed keeping the old date. NOT folded
//    automatically (tested on all live data 23 Dec: extra nights sold only by a reseller, e.g. a three-night run with
//    one night on Ticketmaster, look the same); returned as 'check' for a person or a check against the tour page.
//  - Sport: a club is the 'act' for all its fixtures, so only the same match (same home and away club, same day)
//    is folded; women's, youth and cup games and add-ons (parking, hospitality, 'does not include a ticket') never.
//  - Anything else is left alone.
// The seller link moves to the kept listing, so no ticket option is lost.

export interface ActShow { id: string; title: string; source: string | null; start: string; venueId: string | null; city: string; actId: string }
import { parseFixtureTitle } from './plFixtures.ts'

export interface ActFold { from: ActShow; into: ActShow; why: 'same day' | 'check' }

const RESALE_MADE = new Set(['gigsberg', 'stubhub'])
const PREMIUM = /\b(venue premium|premium (?:package|ticket|experience|seat)s?|hospitality|vip|lounge|platinum|meet (?:and|&) greet|package|parking|upgrade|add-?on|picnic|does(?:n['’]?t| not) include)\b/i
const FIXTURE = /\s(?:v|vs|versus)\.?\s/i
const day = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
const town = (c: string) => c.toLowerCase().replace(/[^a-z]+/g, ' ').trim()

export function findActFolds(shows: ActShow[], venueKey: (id: string | null) => string | null = id => id): ActFold[] {
  const groups = new Map<string, ActShow[]>()
  for (const s of shows) {
    if (PREMIUM.test(s.title)) continue
    const k = `${s.actId}|${town(s.city)}`
    groups.set(k, [...(groups.get(k) ?? []), s])
  }
  const out: ActFold[] = []
  for (const list of groups.values()) {
    const primary = list.filter(s => !RESALE_MADE.has(s.source ?? ''))
    if (!primary.length) continue
    for (const f of list.filter(s => RESALE_MADE.has(s.source ?? ''))) {
      // Nearest start time of day (a rescheduled 7pm show is the new date's 7pm show, not its matinee).
      const mins = (iso: string) => { const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)).split(':').map(Number); return h * 60 + m }
      const nearest = (cands: ActShow[]) => cands.slice().sort((a, b) => Math.abs(mins(a.start) - mins(f.start)) - Math.abs(mins(b.start) - mins(f.start)))[0]
      if (FIXTURE.test(f.title)) {
        const fx = parseFixtureTitle(f.title)
        const same = fx ? primary.filter(p => day(p.start) === day(f.start) && (q => !!q && q.home === fx.home && q.away === fx.away)(parseFixtureTitle(p.title))) : []
        if (same.length) out.push({ from: f, into: nearest(same), why: 'same day' })
        continue
      }
      const sameDay = primary.filter(p => day(p.start) === day(f.start) && !FIXTURE.test(p.title))
      if (sameDay.length) { out.push({ from: f, into: nearest(sameDay), why: 'same day' }); continue }
      const near = primary.filter(p => Math.abs(Date.parse(p.start) - Date.parse(f.start)) <= 75 * 86_400_000)
      const days = new Set(near.map(p => day(p.start)))
      if (days.size !== 1) continue
      const fv = venueKey(f.venueId)
      if (!fv || !near.every(p => venueKey(p.venueId) === fv)) continue
      out.push({ from: f, into: nearest(near), why: 'check' })
    }
  }
  return out
}
