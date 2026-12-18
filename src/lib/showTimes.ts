// Finish times and act times from listing text (Chris, 18 Dec 2026: "we should have correct set times... I don't want
// to mislead people"). Ticketmaster and promoter listings often say "Doors 18:30 Show 19:30 Curfew 22:00" or "Support
// Spinors starts at 20:00; Britallica starts at 20:30". We show only what a listing actually says; nothing is guessed.
// Pure module for node --test.

const TIME = String.raw`(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?`

/** "22:00", "10pm", "10.30pm" -> "22:00"; an evening show's "10:30" without am/pm -> "22:30". Null when vague. */
function hhmm(h: string, m: string | undefined, ampm: string | undefined, evening: boolean): string | null {
  let hour = Number(h)
  const minute = m ? Number(m) : 0
  if (!m && !ampm) return null
  if (hour > 23 || minute > 59) return null
  const ap = ampm?.toLowerCase()
  if (ap === 'pm' && hour < 12) hour += 12
  if (ap === 'am' && hour === 12) hour = 0
  if (!ap && evening && hour < 12 && hour + 12 <= 23) hour += 12
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

const FINISH = new RegExp(String.raw`\b(?:curfew(?:\s*time)?|(?:the\s+)?(?:event|show)\s+(?:ends|finishes)|finish(?:es)?\s+(?:at|by)|ends\s+at)\s*(?::|-|–|at|by)?\s*${TIME}`, 'i')

/** The listed finish time (curfew), "HH:MM", when the listing gives one and it comes after the start. */
export function parseFinishTime(text: string | null | undefined, startHHMM: string | null): string | null {
  const m = FINISH.exec(String(text ?? ''))
  if (!m) return null
  const evening = !!startHHMM && startHHMM >= '12:00'
  const t = hhmm(m[1], m[2], m[3], evening)
  if (!t) return null
  if (startHHMM && t <= startHHMM && !(t < '06:00')) return null   // before the show starts: not a finish time
  return t
}

export interface ActTime { act: string; time: string }

const ACT = new RegExp(String.raw`(?:^|[.;,]\s*|\b(?:then|and)\s+)((?:[Ss]upport\s+)?[A-Z][\w&'’.\- ]{1,40}?)\s+(?:starts|is on stage|on stage|takes the stage|goes on|plays)\s+(?:at\s+)?${TIME}`, 'g')

/** Act-by-act times the listing states ("Support Spinors starts at 20:00; Britallica starts at 20:30"). */
export function parseActTimes(text: string | null | undefined, startHHMM: string | null): ActTime[] {
  const evening = !!startHHMM && startHHMM >= '12:00'
  const out: ActTime[] = []
  for (const m of String(text ?? '').matchAll(ACT)) {
    const act = m[1].replace(/^[Ss]upport\s+/, '').trim()
    if (/^(doors?|gates?|the show|show|event|music|first act|it|this|which|that)$/i.test(act)) continue
    if (/\b(open|opens|act|doors?|gates?|at|is|the show|music|event)\b/i.test(act) || act.split(/\s+/).length > 5) continue
    const time = hhmm(m[2], m[3], m[4], evening)
    if (time && !out.some(o => o.act === act)) out.push({ act, time })
  }
  return out.sort((a, b) => a.time.localeCompare(b.time))
}
