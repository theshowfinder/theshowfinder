// The "at a glance" line at the top of a show page (Chris, 21 Dec 2026: a clear fact box on every show page). Only
// facts we hold: times the listing gives, support acts it names, an age limit it states, the nearest station, and how
// many sellers the page compares. Anything we don't know is left out, never guessed. Pure module for node --test.

export interface GlanceInput {
  start: string | null          // "19:30" or null when the listing has no real time
  /** What the time is (timeTruth.ts): 'listed' and 'premium' are not called the start. */
  startLabel?: string
  doors: string | null
  finish: string | null
  support: string[] | null | undefined
  age: string | null | undefined // a sentence from the listing (listingFacts.ts / Ticketmaster)
  station: string | null        // "Leeds station (0.6 miles)"
  sellers: number
  soldOut: boolean
}

export interface GlanceFact { icon: string; text: string }

/** "14+" from "The listing says this event is 14+ only."; otherwise "Age limit: see below". */
export function shortAge(age: string | null | undefined): string | null {
  if (!age) return null
  const plus = age.match(/\b(1[0-9]|2[01])\s*\+/)
  if (plus) return `${plus[1]}+ only`
  const over = age.match(/\bover[\s-]+(1[0-9]|2[01])s?\b/i)
  if (over && !/accompanied/i.test(age)) return `Over ${over[1]}s`
  return 'Age limits apply'
}

export function glanceFacts(g: GlanceInput): GlanceFact[] {
  const out: GlanceFact[] = []
  const times = [g.doors ? `Doors ${g.doors}` : null, g.start ? `${g.startLabel ?? 'Starts'} ${g.start}` : null, g.finish ? `Ends by ${g.finish}` : null].filter(Boolean)
  if (times.length) out.push({ icon: '🕖', text: times.join(' · ') })
  const support = (g.support ?? []).filter(Boolean)
  if (support.length) out.push({ icon: '🎤', text: `With ${support.slice(0, 3).join(', ')}${support.length > 3 ? ` and ${support.length - 3} more` : ''}` })
  const age = shortAge(g.age)
  if (age) out.push({ icon: '🔞', text: age })
  if (g.station) out.push({ icon: '🚉', text: g.station })
  if (g.sellers >= 2) out.push({ icon: '🎟️', text: `${g.sellers} sellers compared${g.soldOut ? ' · sold out at the box office' : ''}` })
  else if (g.soldOut) out.push({ icon: '🎟️', text: 'Sold out at the box office' })
  return out
}
