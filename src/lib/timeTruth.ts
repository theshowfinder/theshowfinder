// What a show's time really is (23 Dec 2026, Geoff's reports). Ticketmaster's UK feed gives one time per event and for
// many shows it is the doors time, not the start (We Saw That: 34 of 35 dates); for "Venue Premium" packages it is the
// hospitality arrival time (PAW Patrol Leeds: 12:00 for a 2:30pm show). On 18 Dec titles began to say "Start Time"
// whenever we had a time, which stated something we don't know. Now a time is called the start only when we know it is:
//  • 'start'   : the listing gives doors and a later start, or act times that don't have the doors open at that very
//                time, or the show was listed by its organiser;
//  • 'premium' : a premium / hospitality package: its time is when the package starts, not the show;
//  • 'listed'  : one time from a seller's feed: may be doors or start, and the page says so;
//  • 'none'    : no real time (midnight placeholders are never shown).
// Pure module for node --test.

export type TimeKind = 'start' | 'premium' | 'listed' | 'none'

const PREMIUM = /\b(venue premium|premium (?:package|ticket|experience|seat)s?|hospitality|vip (?:package|experience|ticket)s?|lounge (?:package|access)|platinum package)\b/i

export function isPremiumPackage(title: string | null | undefined): boolean {
  return PREMIUM.test(title ?? '')
}

export function timeKind(a: { title: string; start: string | null; doors: string | null; source?: string | null; hasActTimes?: boolean }): TimeKind {
  if (!a.start) return 'none'
  if (isPremiumPackage(a.title)) return 'premium'
  if (a.doors && a.doors < a.start) return 'start'
  if (a.source === 'organiser' || (a.hasActTimes && a.doors !== a.start)) return 'start'
  return 'listed'
}

/** The label for the time box and the at-a-glance line. */
export function timeLabel(kind: TimeKind): string {
  return kind === 'premium' ? 'Premium package from' : kind === 'start' ? 'Starts' : 'Listed time'
}

/** One-line explanation shown under a 'listed' or 'premium' time. */
export function timeNote(kind: TimeKind, seller: string | null): string | null {
  if (kind === 'listed') return `The time ${seller ?? 'the seller'} gives. For many shows this is when doors open, so check your ticket for the start time.`
  if (kind === 'premium') return 'When the premium package begins (arrival, hospitality). The show itself starts later: check the ticket.'
  return null
}
