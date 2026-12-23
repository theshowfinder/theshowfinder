// One show, several times (Chris, 23 Dec 2026: "we somehow need to work out a way to not have a conflict when one
// import says 6 and one says 6.30"). Every source's time for a show is a claim; this module turns the claims into one
// answer, the same way every night, so a show never flips between two times. Pure module for node --test.
//
// Rules, in order:
//  1. Ignore placeholders (00:00) and premium / hospitality listings (their time is the package, not the show).
//  2. A time a source labels (doors in the listing text, Ticketmaster's doorsTimes, an organiser's own start) wins
//     over an unlabelled one.
//  3. Unlabelled times within 10 minutes of each other are the same time (19:00 vs 19:05 is noise): the most
//     common one stands, ties go to the more trusted source.
//  4. Two times 15 minutes to 2 hours apart are doors and start: the earlier is doors, the later is the start.
//     This is how UK listings differ in practice (Ticketmaster often gives doors, See Tickets the show; 23 Dec check:
//     358 shows 30 min apart, 122 shows 60 min apart). Geoff's We Saw That report confirmed it on the venue's site.
//  5. A time more than 2 hours from the best-supported time is an outlier (another performance, or a wrong listing):
//     it is left out and reported, never shown.

export type ClaimLabel = 'doors' | 'start' | 'unknown'
export interface TimeClaim { source: string; hhmm: string | null | undefined; label?: ClaimLabel; title?: string | null }
export interface ResolvedTimes {
  start: string | null          // HH:MM, London
  doors: string | null          // HH:MM, London, only when earlier than start
  how: 'none' | 'single' | 'agreed' | 'pair' | 'labelled'
  outliers: TimeClaim[]         // claims left out (more than 2 hours from the answer)
}

const TRUST = ['organiser', 'venue', 'ticketmaster', 'see_tickets', 'axs', 'eventim', 'council', 'stubhub', 'gigsberg']
const trust = (s: string) => { const i = TRUST.findIndex(t => s === t || s.endsWith('_' + t) || s.startsWith(t)); return i === -1 ? TRUST.length : i }
const PREMIUM = /\b(venue premium|premium (?:package|ticket|experience|seat)s?|hospitality|vip (?:package|experience|ticket)s?|lounge (?:package|access)|platinum package|early entry)\b/i

export function toMinutes(hhmm: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec((hhmm ?? '').trim())
  if (!m) return null
  const h = Number(m[1]), min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
}
const fmt = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`

interface C { m: number; source: string; label: ClaimLabel; claim: TimeClaim }

/** Groups times within 10 minutes; each group's value is its most common time, ties to the more trusted source. */
function clusters(cs: C[]): Array<{ m: number; n: number; best: number; members: C[] }> {
  const sorted = [...cs].sort((a, b) => a.m - b.m)
  const groups: C[][] = []
  for (const c of sorted) {
    const g = groups[groups.length - 1]
    if (g && c.m - g[0].m <= 10) g.push(c); else groups.push([c])
  }
  return groups.map(g => {
    const counts = new Map<number, C[]>()
    for (const c of g) counts.set(c.m, [...(counts.get(c.m) ?? []), c])
    const pick = [...counts.entries()].sort((a, b) => b[1].length - a[1].length || Math.min(...a[1].map(c => trust(c.source))) - Math.min(...b[1].map(c => trust(c.source))))[0]
    return { m: pick[0], n: g.length, best: Math.min(...g.map(c => trust(c.source))), members: g }
  })
}

export function resolveTimes(claims: TimeClaim[], opts: { pairs?: boolean } = {}): ResolvedTimes {
  const cs: C[] = []
  for (const c of claims) {
    const m = toMinutes(c.hhmm)
    if (m == null || m === 0) continue
    if (PREMIUM.test(c.title ?? '')) continue
    cs.push({ m, source: c.source, label: c.label ?? 'unknown', claim: c })
  }
  if (!cs.length) return { start: null, doors: null, how: 'none', outliers: [] }
  // A morning time that is exactly 12 hours before another claim is the same time written as a.m. (feeds that send
  // "8:00" for 8pm; the importer's eveningFix already corrects these on our side).
  for (const c of cs) if (c.m < 720 && cs.some(o => o.m === c.m + 720)) c.m += 720
  // Sport and anything without doors (opts.pairs false): no doors/start pairing, the best-supported time stands.
  if (opts.pairs === false) {
    const best = clusters(cs).sort((a, b) => b.n - a.n || a.best - b.best)[0]
    const out = cs.filter(c => Math.abs(c.m - best.m) > 10).map(c => c.claim)
    return { start: fmt(best.m), doors: null, how: cs.length > 1 ? 'agreed' : 'single', outliers: out }
  }

  // The anchor: a labelled start if there is one, else the best-supported group.
  const labelledStart = clusters(cs.filter(c => c.label === 'start')).sort((a, b) => b.n - a.n || a.best - b.best)[0]
  const all = clusters(cs).sort((a, b) => b.n - a.n || a.best - b.best)
  const anchor = labelledStart?.m ?? all[0].m
  const near = cs.filter(c => Math.abs(c.m - anchor) <= 120)
  const outliers = cs.filter(c => Math.abs(c.m - anchor) > 120).map(c => c.claim)

  const doorsLabelled = clusters(near.filter(c => c.label === 'doors')).sort((a, b) => b.n - a.n || a.best - b.best)[0]
  if (labelledStart) {
    const earlier = clusters(near.filter(c => c.label !== 'start' && c.m <= labelledStart.m - 15)).sort((a, b) => b.n - a.n || a.best - b.best)[0]
    const doors = doorsLabelled && doorsLabelled.m < labelledStart.m ? doorsLabelled.m : earlier?.m ?? null
    return { start: fmt(labelledStart.m), doors: doors != null ? fmt(doors) : null, how: 'labelled', outliers }
  }
  if (doorsLabelled) {
    const later = clusters(near.filter(c => c.label === 'unknown' && c.m >= doorsLabelled.m + 15)).sort((a, b) => b.n - a.n || b.m - a.m)[0]
    if (later) return { start: fmt(later.m), doors: fmt(doorsLabelled.m), how: 'labelled', outliers }
    // Only a doors time is known: show it as the listed time (the page says it may be doors).
    return { start: fmt(doorsLabelled.m), doors: null, how: 'single', outliers }
  }

  const groups = clusters(near).sort((a, b) => a.m - b.m)
  if (groups.length === 1) return { start: fmt(groups[0].m), doors: null, how: near.length > 1 ? 'agreed' : 'single', outliers }
  // Two or more times within 2 hours: the earliest is doors; the start is the best-supported later time (ties: latest).
  const doors = groups[0]
  const later = groups.slice(1).filter(g => g.m - doors.m >= 15).sort((a, b) => b.n - a.n || b.m - a.m)[0]
  if (!later) return { start: fmt(groups[groups.length - 1].m), doors: null, how: 'agreed', outliers }
  return { start: fmt(later.m), doors: fmt(doors.m), how: 'pair', outliers }
}

/**
 * A feed re-sending its one time must not undo a resolved doors + start (the nightly Ticketmaster sync rewrote the
 * start every night, so a show flipped between 18:30 and 19:30). When the incoming time is the doors or the start we
 * already hold, on the same day, and the feed doesn't label its own doors, the resolved pair stays.
 */
export function keepResolvedTimes(
  existing: { start_date: string | null; doors_time: string | null } | null | undefined,
  incoming: { start_date: string; doors_time: string | null },
): { start_date: string; doors_time: string | null } {
  if (!existing?.start_date || !existing.doors_time) return incoming
  const es = Date.parse(existing.start_date), ed = Date.parse(existing.doors_time), is = Date.parse(incoming.start_date)
  if (![es, ed, is].every(Number.isFinite) || ed >= es) return incoming
  if (incoming.doors_time && Date.parse(incoming.doors_time) !== ed) return incoming   // the feed labels its own doors
  if (is !== es && is !== ed) return incoming                                          // a genuinely new time
  return { start_date: existing.start_date, doors_time: existing.doors_time }
}

/** One row of facts_time_claims() (migration 152): a live show, its current times and every seller's time that day. */
export interface EventTimeRow {
  title: string; source: string | null; category: string | null
  current: string | null; currentDoors: string | null   // HH:MM London; currentDoors only when earlier than current
  multi_show: boolean
  claims: TimeClaim[]
}
export interface EventTimeDecision { start: string; doors: string | null; how: ResolvedTimes['how'] }
export interface EventTimeReport { report: string }

const MULTI_PERFORMANCE = /\b(matinee|evening (?:show|performance)|afternoon (?:show|performance)|early show|late show|morning (?:show|session)|(?:1st|2nd|first|second) (?:show|performance|house))\b/i
const NO_DOORS = new Set(['sports', 'sport'])

/**
 * What the nightly facts check should set for one show, or null to leave it. The guards (23 Dec 2026, tested on all
 * 14,467 live shows with seller times before going live). Returns null to leave the show, or a report for a person:
 *  • two performances of one title that day, a "matinee"/"evening show" title, a premium package: left alone;
 *  • a show made from a seller's feed follows that feed's own current time (as dates do, step 7), unless the feed's
 *    time is the same time written as a.m.;
 *  • when we hold doors and start, our start counts as a labelled start, so the answer never flips;
 *  • sport has no doors: the best-supported kick-off stands (TV picks move 15:00 to 12:30 or 17:30);
 *  • a move of more than 2 hours needs two different sellers agreeing; one seller alone is reported, not applied.
 */
/** A time written in the show's own title ("... Nottingham 7pm", "Late Show 9.30pm") is its start. */
export function timeFromTitle(title: string): string | null {
  // Not at the start of the title ("4am Kru" is a band) and not followed by a word ("7pm Show" is unclear).
  const m = /(?:[\s\-–@|,(])(?:at\s+|from\s+|starts?\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b(?!\s*[a-z])/i.exec(title)
  if (!m) return null
  let h = Number(m[1]) % 12; if (m[3].toLowerCase() === 'pm') h += 12
  const min = Number(m[2] ?? 0)
  return h < 24 && min < 60 ? fmt(h * 60 + min) : null
}

export function decideEventTime(r: EventTimeRow): EventTimeDecision | EventTimeReport | null {
  if (r.multi_show || MULTI_PERFORMANCE.test(r.title) || PREMIUM.test(r.title)) return null
  const cur = toMinutes(r.current), curDoors = toMinutes(r.currentDoors)
  let claims = r.claims.filter(c => toMinutes(c.hhmm))
  const own = r.source ? claims.filter(c => c.source === r.source) : []
  const ownM = own.length === 1 ? toMinutes(own[0].hhmm)! : null
  // A show made from a seller's feed follows that feed (as dates do, step 7) unless the feed's time is one we already
  // hold (our start or doors) or the same time written as a.m.
  let keepCurrent = true
  if (ownM != null && cur) {
    if (ownM + 720 === cur) claims = claims.filter(c => c !== own[0])
    else if (ownM !== cur && ownM !== curDoors) keepCurrent = false
  }
  const titled = timeFromTitle(r.title)
  const currentClaims: TimeClaim[] = [
    ...(keepCurrent && cur ? [{ source: r.source ?? 'ticketmaster', hhmm: r.current, label: (r.currentDoors ? 'start' : 'unknown') as ClaimLabel }] : []),
    ...(keepCurrent && r.currentDoors ? [{ source: 'current', hhmm: r.currentDoors, label: 'doors' as const }] : []),
    ...(titled ? [{ source: 'title', hhmm: titled, label: 'start' as const }] : []),
  ]
  const sport = NO_DOORS.has((r.category ?? '').toLowerCase()) || /\s(?:v|vs)\.?\s/i.test(r.title)
  const res = resolveTimes([...currentClaims, ...claims], { pairs: !sport })
  if (!res.start || res.how === 'none') return null
  const to = toMinutes(res.start)!
  // Our own seller's time, or a big move, needs two different sellers to overrule it.
  const agreeing = new Set(claims.filter(c => Math.abs((toMinutes(c.hhmm) ?? -999) - to) <= 10).map(c => c.source))
  const doors = res.doors ?? (res.start === r.current ? r.currentDoors : null)
  if (res.start === r.current && doors === r.currentDoors) return null
  const ownIsDoors = ownM != null && doors != null && toMinutes(doors) === ownM
  if (!titled && ownM != null && Math.abs(to - ownM) > 10 && !ownIsDoors && agreeing.size < 2) return { report: `our seller says ${own[0].hhmm}, another says ${res.start}` }
  if (!titled && cur && Math.abs(to - cur) > 120 && agreeing.size < 2) return { report: `${r.current} -> ${res.start} is a move of over 2 hours with one seller only` }
  return { start: res.start, doors, how: res.how }
}
