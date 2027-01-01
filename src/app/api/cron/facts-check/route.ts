import { NextResponse } from 'next/server'
import { refreshPage, refreshSitemap } from '@/lib/refreshPage'
import { createAdminClient } from '@/lib/supabase/admin'
import { withJobRun } from '@/lib/jobRuns'
import { pickKeeper, type DupRow } from '@/lib/factsCheck'
import { sellerCount } from '@/lib/pageValue'
import { cancelledByTitle, postponedByTitle } from '@/lib/ticketmasterStatus'
import { groupMultiDay, pickDayKeeper, type DayRow } from '@/lib/multiDay'
import { listingFacts } from '@/lib/listingFacts'
import { doorsAndStart } from '@/lib/timePairs'
import { decideEventTime, type TimeClaim } from '@/lib/timeResolve'
import { matchFixtures, type PlFixture, type PlTeam, type ShowRow } from '@/lib/plFixtures'
import { findActFolds, type ActShow } from '@/lib/actDuplicates'
import { londonToUtcIso, eveningFix } from '@/lib/feedImportRules'
import { isTownOnlyVenue, venueFromTitle } from '@/lib/townOnlyVenue'
import { findSameVenueInCity } from '@/lib/venueAlias'
import { invariantIssues, beforeAfterLines } from '@/lib/invariants'
import { alertAdmin } from '@/lib/adminAlert'
import { quotedSubtitles, staleSubtitle, timeFromBookingPage } from '@/lib/localFacts'
import { parseRobots, robotsAllows } from '@/lib/localEventParsing'
import { cancelledBySeller, type ShowRow as CancelRow } from '@/lib/sellerCancellations'
import { decidePair, type PairRow } from '@/lib/sellerFirst'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

// Nightly facts check (06:40 UTC, after the imports; Chris, 18 Dec 2026: "always factual ... always monitoring").
// Fixes only what is certain, and reports the rest through the health panel and alert email (factsCheck.ts):
//  1. A show listed twice (same venue, same title, same start time): the copy with fewer sellers is merged into the
//     other, and any seller link only the copy had is kept on the main listing.
//  2. A live listing whose own title says CANCELLED or POSTPONED gets that status.
//  3. A headline news story whose shows are all past, cancelled or gone stops being a headline.
//  4. Multi-day events (Chris, 21 Dec 2026): the days and passes of one event at one venue are folded onto one page,
//     the first day still to come (src/lib/multiDay.ts). Re-picked every night, so when day 1 is over day 2 takes over.
//     Seller links are not carried over: each day keeps its own tickets, which the kept page lists.
//  5. Facts from the seller's listing (Chris, 21 Dec 2026: raise pages to the bar with real facts): the See Tickets row
//     matched to a show gives its support act, an age limit and a doors time the show did not have yet
//     (src/lib/listingFacts.ts). Only fills gaps, never overwrites. Up to 800 shows a night until all are done.
//  6. Doors and start from two listings (23 Dec 2026, Geoff): a seller's listing and a council listing of the same show
//     on the same day, 15 minutes to 2 hours apart. The earlier time is doors, the later the start; the council copy is
//     folded into the seller's (facts_time_pairs, migration 151; src/lib/timePairs.ts). Re-applied every night, so the
//     2am Ticketmaster sync putting its single time back does not undo it.
//  7. Seller listings whose date moved (full site check, 23 Dec 2026): See Tickets / Gigsberg / StubHub rows whose date
//     no longer matches the show they are linked to. A show we made from that feed follows the feed's new date
//     (rescheduled gigs, football moved for TV: 78 See Tickets and 43 Gigsberg shows had the old date). A link on
//     another seller's show is taken off and the row goes back to review: it is for a different date.
//  8. Shows filed under a town-only venue ("Bath", "Sheffield": 544 shows) whose title names a venue we already have
//     ("... at Komedia Bath", "... at The Mission Theatre") move to that venue. Never creates venues.
// ?dry=1 reports without changing anything.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any
const LINKS = ['tickets_url', 'see_tickets_affiliate_url', 'gigsberg_affiliate_url', 'stubhub_url', 'ttd_url', 'own_ticket_url'] as const

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const dry = new URL(request.url).searchParams.get('dry') === '1'
  const db = createAdminClient() as Loose
  const now = new Date().toISOString()
  const out = { merged: 0, statusFixed: 0, headlinesDropped: 0, daysFolded: 0, factsAdded: 0, timesFixed: 0, timesResolved: 0, timesPending: 0, timeReports: 0, kickoffsSet: 0, fixturesFolded: 0, kickoffsChecked: 0, actFolded: 0, actToCheck: 0, descriptionsDropped: 0, bookingTimesSet: 0, bookingTimesChecked: 0, datesFollowed: 0, linksUnmatched: 0, venuesFixed: 0, councilCancelledBySeller: 0, pairsFolded: 0, pairsClosed: 0, samples: [] as string[] }
  // ?steps=6,7 runs only those steps (the 3-hourly freshness run); default is every step.
  const stepsParam = new URL(request.url).searchParams.get('steps')
  const only = stepsParam ? new Set(stepsParam.split(',').map(Number)) : null
  const want = (n: number) => !only || only.has(n)
  // What must be true, counted before the fixes (site_invariants, migration 152; src/lib/invariants.ts).
  const readInvariants = async () => { const { data, error } = await db.rpc('site_invariants'); return error ? null : data }
  const before = await readInvariants()

  // 0. Official Premier League kick-offs (Geoff, 23 Dec 2026). src/lib/plFixtures.ts. A show matched to a confirmed
  //    fixture takes its kick-off, any second page for the fixture folds into it, and it is locked against feed times
  //    and dates (steps 6b and 7 leave it alone), because sellers' own pages can stay stale for weeks.
  const kickoffLocked = new Set<string>()
  {
    const { data: lockedRows } = await db.from('events').select('id').eq('details->>kickoff_source', 'premier-league').gt('start_date', now).limit(2000)
    for (const r of (lockedRows ?? []) as Loose[]) kickoffLocked.add(r.id)
  }
  if (want(0)) {
    try {
      const get = async (u: string) => { const r = await fetch(u, { headers: { 'user-agent': 'TheShowFinder fixture check (hello@theshowfinder.com)' }, signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`${u} ${r.status}`); return r.json() }
      const boot = await get('https://fantasy.premierleague.com/api/bootstrap-static/') as { teams: PlTeam[] }
      const fixtures = (await get('https://fantasy.premierleague.com/api/fixtures/?future=1') as PlFixture[])
      const horizon = new Date(Date.now() + 200 * 86_400_000).toISOString()
      const shows: Array<ShowRow & { details: Loose }> = []
      const seen = new Set<string>()
      for (const pattern of ['% vs %', '% v %']) {
        for (let from = 0; from < 20000; from += 1000) {
          const { data } = await db.from('events').select('id, title, start_date, source, details, tickets_url, see_tickets_affiliate_url, gigsberg_affiliate_url, stubhub_url')
            .ilike('title', pattern).gt('start_date', now).lt('start_date', horizon).is('merged_into', null).in('status', ['upcoming', 'on_sale', 'sold_out'])
            .order('id').range(from, from + 999)
          for (const e of (data ?? []) as Loose[]) {
            if (seen.has(e.id)) continue
            seen.add(e.id)
            shows.push({ id: e.id, title: e.title, start_date: e.start_date, source: e.source, details: e.details, sellers: [e.tickets_url, e.see_tickets_affiliate_url, e.gigsberg_affiliate_url, e.stubhub_url].filter(Boolean).length })
          }
          if ((data ?? []).length < 1000) break
        }
      }
      const byId = new Map(shows.map(s => [s.id, s]))
      for (const m of matchFixtures(boot.teams ?? [], fixtures, shows)) {
        out.kickoffsChecked++
        kickoffLocked.add(m.keep.id)
        if (m.move) { out.kickoffsSet++; if (out.samples.length < 60) out.samples.push(`kick-off: ${m.keep.title} ${m.keep.start_date} -> ${m.kickoff} (Premier League)`) }
        for (const f of m.fold) { out.fixturesFolded++; if (out.samples.length < 60) out.samples.push(`fixture fold: ${f.title} ${f.start_date} -> ${m.keep.title} ${m.kickoff}`) }
        if (dry) continue
        const details = { ...(byId.get(m.keep.id)?.details ?? {}), kickoff_source: 'premier-league', kickoff_fixture: m.fixtureId, kickoff_checked_at: now }
        await db.from('events').update({ ...(m.move ? { start_date: m.kickoff, doors_time: null } : {}), details, updated_at: now }).eq('id', m.keep.id)
        for (const f of m.fold) await db.from('events').update({ merged_into: m.keep.id, updated_at: now }).eq('id', f.id)
      }
    } catch (err) {
      out.samples.push(`kick-offs: skipped (${(err as Error).message})`)
    }
  }

  if (want(1)) {
  // 1. Duplicates.
  const { data: groups, error: gErr } = await db.rpc('facts_duplicate_groups')
  if (gErr) return NextResponse.json({ success: false, error: `facts_duplicate_groups: ${gErr.message} (run migration 149)` }, { status: 500 })
  for (const g of (groups ?? []) as Array<{ ids: string[] }>) {
    const { data: rows } = await db.from('events').select(`id, title, source, created_at, ${LINKS.join(', ')}`).in('id', g.ids).is('merged_into', null)
    const list = (rows ?? []) as Loose[]
    if (list.length < 2) continue
    const keep = pickKeeper(list.map(r => ({ id: r.id, source: r.source, created_at: r.created_at, sellers: sellerCount(r) }) as DupRow))
    const keeper = list.find(r => r.id === keep.id)
    for (const r of list.filter(x => x.id !== keep.id)) {
      const fill: Record<string, string> = {}
      for (const k of LINKS) if (!keeper[k] && r[k]) { fill[k] = r[k]; keeper[k] = r[k] }
      if (out.samples.length < 20) out.samples.push(`merge: ${r.title} (${r.source ?? 'tm'}) -> ${keep.source ?? 'tm'}${Object.keys(fill).length ? ` +${Object.keys(fill).join(',')}` : ''}`)
      out.merged++
      if (dry) continue
      if (Object.keys(fill).length) await db.from('events').update({ ...fill, updated_at: now }).eq('id', keep.id)
      await db.from('events').update({ merged_into: keep.id, updated_at: now }).eq('id', r.id).is('merged_into', null)
    }
  }
  }

  if (want(2)) {
  // 2. Titles that say cancelled / postponed.
  const { data: flagged } = await db.from('events').select('id, title, status').gt('start_date', now).is('merged_into', null)
    .in('status', ['upcoming', 'on_sale', 'sold_out']).or('title.ilike.%cancel%,title.ilike.%postponed%').limit(500)
  for (const e of (flagged ?? []) as Loose[]) {
    const status = cancelledByTitle(e.title) ? 'cancelled' : postponedByTitle(e.title) ? 'postponed' : null
    if (!status) continue
    out.statusFixed++
    if (out.samples.length < 30) out.samples.push(`${status}: ${e.title}`)
    if (!dry) await db.from('events').update({ status, updated_at: now }).eq('id', e.id).eq('status', e.status)
  }
  }

  if (want(3)) {
  // 3. Headline stories with no live show left.
  const { data: stories } = await db.from('news_stories').select('id, slug, event_ids').eq('status', 'published').eq('is_headline', true).limit(1000)
  for (const s of (stories ?? []) as Array<{ id: string; slug: string; event_ids: string[] | null }>) {
    const ids = s.event_ids ?? []
    const { count } = ids.length
      ? await db.from('events').select('id', { count: 'exact', head: true }).in('id', ids).gt('start_date', now).is('merged_into', null).in('status', ['upcoming', 'on_sale', 'sold_out'])
      : { count: 0 }
    if ((count ?? 0) > 0) continue
    out.headlinesDropped++
    if (out.samples.length < 40) out.samples.push(`not a headline any more: ${s.slug}`)
    if (!dry) await db.from('news_stories').update({ is_headline: false }).eq('id', s.id)
  }
  }

  if (want(4)) {
  // 4. Multi-day events. Rows merged into something outside their own group (a duplicate merge) are left alone.
  {
    // Paged: the database returns at most 1,000 rows a request (the first version stopped at 1,000 of ~2,400).
    const rows: DayRow[] = []
    for (let from = 0; from < 20000; from += 1000) {
      const { data: cand } = await db.from('events').select('id, title, venue_id, start_date, merged_into')
        .gt('start_date', now).in('status', ['upcoming', 'on_sale', 'sold_out'])
        .or('title.ilike.%day %,title.ilike.%day,title.ilike.%night %,title.ilike.%night,title.ilike.%pass%,title.ilike.%ticket%')
        .order('id').range(from, from + 999)
      rows.push(...((cand ?? []) as DayRow[]))
      if ((cand ?? []).length < 1000) break
    }
    for (const group of groupMultiDay(rows)) {
      const ids = new Set(group.map(g => g.id))
      const members = group.filter(g => !g.merged_into || ids.has(g.merged_into))
      if (members.length < 2) continue
      const keeper = pickDayKeeper(members)
      if (!keeper) continue
      if (keeper.merged_into) {
        if (out.samples.length < 50) out.samples.push(`days: ${keeper.title} is the page now`)
        if (!dry) await db.from('events').update({ merged_into: null, updated_at: now }).eq('id', keeper.id)
      }
      for (const m of members) {
        if (m.id === keeper.id || m.merged_into === keeper.id) continue
        out.daysFolded++
        if (out.samples.length < 50) out.samples.push(`days: ${m.title} -> ${keeper.title}`)
        if (!dry) await db.from('events').update({ merged_into: keeper.id, updated_at: now }).eq('id', m.id)
      }
    }
  }
  }

  if (want(5)) {
  // 5. Facts from the See Tickets listing.
  {
    const today = now.slice(0, 10)
    let budget = 800
    for (let from = 0; from < 30000 && budget > 0; from += 1000) {
      const { data: cat } = await db.from('see_tickets_catalogue_events')
        .select('matched_event_id, primary_artist, second_artist, feed_description')
        .not('matched_event_id', 'is', null).is('gone_at', null).gte('event_date', today)
        .order('id').range(from, from + 999)
      const rows = (cat ?? []) as Array<{ matched_event_id: string; primary_artist: string | null; second_artist: string | null; feed_description: string | null }>
      if (!rows.length) break
      // In chunks of 150 ids: 1,000 ids in one request is too long an address and silently returned nothing
      // (22 Dec: 0 facts added).
      const allIds = [...new Set(rows.map(r => r.matched_event_id))]
      const evs: Loose[] = []
      for (let i = 0; i < allIds.length; i += 150) {
        const { data } = await db.from('events').select('id, title, start_date, doors_time, details').in('id', allIds.slice(i, i + 150)).is('merged_into', null)
        evs.push(...(data ?? []))
      }
      const byId = new Map(evs.map(e => [e.id, e]))
      for (const c of rows) {
        const e = byId.get(c.matched_event_id)
        if (!e || budget <= 0) continue
        const f = listingFacts({ title: e.title, start_date: e.start_date, primary_artist: c.primary_artist, second_artist: c.second_artist, feed_description: c.feed_description })
        const details = { ...(e.details ?? {}) }
        const patch: Record<string, unknown> = {}
        if (f.support && !(details.support?.length)) { details.support = [f.support]; patch.details = details }
        if (f.age && !details.age) { details.age = f.age; patch.details = details }
        if (f.doors_time && !e.doors_time) patch.doors_time = f.doors_time
        if (!Object.keys(patch).length) continue
        byId.delete(e.id)   // one update per show even if two catalogue rows point at it
        budget--
        out.factsAdded++
        if (out.samples.length < 60) out.samples.push(`facts: ${e.title} +${Object.keys(f).filter(k => k === 'doors_time' ? patch.doors_time : (patch.details as Loose)?.[k]).join(',')}`)
        if (!dry) await db.from('events').update({ ...patch, updated_at: now }).eq('id', e.id)
      }
      if (rows.length < 1000) break
    }
  }
  }

  if (want(6)) {
  // 6. Doors and start from a seller listing plus a council listing.
  {
    const { data: pairs, error: pErr } = await db.rpc('facts_time_pairs')
    if (pErr) out.samples.push(`times: skipped (${pErr.message}; run migration 151)`)
    const done = new Set<string>()
    for (const p of (pairs ?? []) as Array<{ council_id: string; seller_id: string; council_start: string; seller_start: string }>) {
      if (done.has(p.council_id)) continue
      done.add(p.council_id)
      const t = doorsAndStart(p.council_start, p.seller_start)
      if (!t) continue
      out.timesFixed++
      if (out.samples.length < 70) out.samples.push(`times: ${p.seller_id} doors ${t.doors.slice(11, 16)} start ${t.start.slice(11, 16)} UTC`)
      if (dry) continue
      await db.from('events').update({ start_date: t.start, doors_time: t.doors, updated_at: now }).eq('id', p.seller_id)
      await db.from('events').update({ merged_into: p.seller_id, updated_at: now }).eq('id', p.council_id).or(`merged_into.is.null,merged_into.eq.${p.seller_id}`)
    }
  }
  // 6b. Every seller's time for the same show, resolved into one doors + start (Chris, 23 Dec 2026: "one import says
  //     6 and one says 6.30"). Rules in src/lib/timeResolve.ts; stable, so a show never flips between two times.
  {
    const hhmm = (iso: string | null) => iso ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) : null
    const day = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
    const rows: Loose[] = []
    for (let from = 0; from < 60000; from += 1000) {
      const { data, error } = await db.rpc('facts_time_claims').range(from, from + 999)
      if (error) { out.samples.push(`times: claims skipped (${error.message}; run migration 152)`); break }
      rows.push(...(data ?? []))
      if ((data ?? []).length < 1000) break
    }
    let budget = 900
    for (const r of rows) {
      if (kickoffLocked.has(r.event_id)) continue
      const cur = hhmm(r.start_date), curDoors = r.doors_time && r.doors_time < r.start_date ? hhmm(r.doors_time) : null
      const d = decideEventTime({ title: r.title, source: r.source, category: r.category, current: cur, currentDoors: curDoors, multi_show: r.multi_show, claims: (r.claims ?? []) as TimeClaim[] })
      if (!d) continue
      if ('report' in d) {
        out.timeReports++
        if (out.samples.length < 120) out.samples.push(`time to check: ${r.title} ${day(r.start_date)}: ${d.report}`)
        continue
      }
      if (budget <= 0) { out.timesPending++; continue }
      const date = day(r.start_date)
      const start = londonToUtcIso(date, d.start)
      const doors = d.doors && d.doors < d.start ? londonToUtcIso(date, d.doors) : null
      budget--; out.timesResolved++
      if (out.samples.length < 110) out.samples.push(`time: ${r.title} ${date} ${cur}${curDoors ? ` (doors ${curDoors})` : ''} -> ${doors ? `doors ${d.doors} ` : ''}start ${d.start} [${d.how}]`)
      if (dry) continue
      await db.from('events').update({ start_date: start, doors_time: doors, updated_at: now }).eq('id', r.event_id)
    }
  }
  }

  if (want(7)) {
  // 7. Seller listings whose date moved.
  {
    const londonDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
    const feeds = [
      { table: 'see_tickets_catalogue_events', source: 'see_tickets', link: 'see_tickets_affiliate_url' },
      { table: 'gigsberg_catalogue_events', source: 'gigsberg', link: 'gigsberg_affiliate_url' },
      { table: 'stubhub_catalogue_events', source: 'stubhub', link: 'stubhub_url' },
    ] as const
    let budget = 400
    const today = now.slice(0, 10)
    for (const f of feeds) {
      const rows: Loose[] = []
      for (let from = 0; from < 40000; from += 1000) {
        const { data } = await db.from(f.table).select('id, matched_event_id, event_date, event_time, name, venue, url')
          .not('matched_event_id', 'is', null).is('gone_at', null).gte('event_date', today).order('id').range(from, from + 999)
        rows.push(...(data ?? []))
        if ((data ?? []).length < 1000) break
      }
      const perEvent = new Map<string, number>()
      for (const r of rows) perEvent.set(r.matched_event_id, (perEvent.get(r.matched_event_id) ?? 0) + 1)
      const ids = [...perEvent.keys()]
      const events = new Map<string, Loose>()
      for (let i = 0; i < ids.length; i += 150) {
        const { data } = await db.from('events').select(`id, title, start_date, source, category, ${f.link}`).in('id', ids.slice(i, i + 150))
        for (const e of (data ?? []) as Loose[]) events.set(e.id, e)
      }
      for (const r of rows) {
        if (budget <= 0) break
        const e = events.get(r.matched_event_id)
        if (!e || !r.event_date || londonDay(e.start_date) === r.event_date) continue
        if (e.source === f.source && !kickoffLocked.has(e.id)) {
          if (perEvent.get(e.id) !== 1) continue   // two rows on one show: can't tell which date is right
          const time = f.source === 'see_tickets' ? eveningFix(r.event_time, { category: e.category, title: e.title, venue: r.venue }) : r.event_time
          const start = londonToUtcIso(r.event_date, time)
          budget--; out.datesFollowed++
          if (out.samples.length < 90) out.samples.push(`date: ${e.title} ${londonDay(e.start_date)} -> ${r.event_date} (${f.source})`)
          if (!dry) await db.from('events').update({ start_date: start, updated_at: now }).eq('id', e.id)
        } else {
          budget--; out.linksUnmatched++
          if (out.samples.length < 90) out.samples.push(`unlink: ${f.source} ${r.name} ${r.event_date} from ${e.title} ${londonDay(e.start_date)}`)
          if (dry) continue
          await db.from(f.table).update({ matched_event_id: null, match_status: 'review', match_reason: `Date ${r.event_date} differs from the linked show (${londonDay(e.start_date)}): facts check`, match_checked_at: now }).eq('id', r.id)
          const current = e[f.link] as string | null
          const base = (u: string | null) => (u ?? '').split('?')[0].replace(/\/$/, '')
          if (current && r.url && (current === r.url || base(current) === base(r.url) || current.includes(encodeURIComponent(base(r.url))))) {
            await db.from('events').update({ [f.link]: null, updated_at: now }).eq('id', e.id)
          }
        }
      }
    }
  }
  }

  if (want(8)) {
  // 8. Town-only venues: move shows to the venue their title names, when we already have it.
  {
    const towns: Loose[] = []
    for (let from = 0; from < 20000; from += 1000) {
      const { data } = await db.from('venues').select('id, name, city').eq('address', 'See venue website').order('id').range(from, from + 999)
      towns.push(...(data ?? []))
      if ((data ?? []).length < 1000) break
    }
    const townVenues = towns.filter(v => isTownOnlyVenue(v.name, v.city))
    for (const tv of townVenues.slice(0, 200)) {
      const { data: shows } = await db.from('events').select('id, title').eq('venue_id', tv.id).gt('start_date', now).is('merged_into', null).limit(500)
      for (const ev of (shows ?? []) as Loose[]) {
        const named = venueFromTitle(ev.title)
        if (!named) continue
        const target = await findSameVenueInCity(db, named, tv.city, null)
        if (!target || target === tv.id) continue
        out.venuesFixed++
        if (out.samples.length < 100) out.samples.push(`venue: ${ev.title} -> ${named}`)
        if (!dry) await db.from('events').update({ venue_id: target, updated_at: now }).eq('id', ev.id)
      }
    }
  }
  }

  if (want(9)) {
  // 9. One act, one show per performance (Geoff, 23 Dec 2026: Jack Whitehall). A show made from a resale feed with
  //    the same headline act, town and day as a primary listing is that performance: it folds in and its seller link
  //    moves across, so no ticket option is lost. A resale show whose date the primary listings don't have (likely a
  //    rescheduled tour) is only reported. Rules and tests: src/lib/actDuplicates.ts.
  {
    const live = ['upcoming', 'on_sale', 'sold_out']
    const sel = 'id, title, source, start_date, venue_id, gigsberg_affiliate_url, gigsberg_url, stubhub_url, see_tickets_affiliate_url, tickets_url, venue:venues(city, details), event_artists!inner(artist_id, is_headliner)'
    const resale: Loose[] = []
    for (let from = 0; from < 10000; from += 1000) {
      const { data } = await db.from('events').select(sel).in('source', ['gigsberg', 'stubhub']).gt('start_date', now).is('merged_into', null).in('status', live).eq('event_artists.is_headliner', true).order('id').range(from, from + 999)
      resale.push(...(data ?? []))
      if ((data ?? []).length < 1000) break
    }
    const actIds = [...new Set(resale.flatMap(e => (e.event_artists ?? []).map((a: Loose) => a.artist_id)))]
    const rows = new Map<string, Loose>()
    for (let i = 0; i < actIds.length; i += 150) {
      const { data } = await db.from('events').select(sel).gt('start_date', now).is('merged_into', null).in('status', live).eq('event_artists.is_headliner', true).in('event_artists.artist_id', actIds.slice(i, i + 150)).limit(5000)
      for (const e of (data ?? []) as Loose[]) rows.set(e.id, e)
    }
    for (const e of resale) rows.set(e.id, e)
    const shows: ActShow[] = []
    for (const e of rows.values()) for (const a of (e.event_artists ?? []) as Loose[]) {
      shows.push({ id: e.id, title: e.title, source: e.source, start: e.start_date, venueId: (e.venue?.details?.duplicate_of as string) ?? e.venue_id, city: e.venue?.city ?? '', actId: a.artist_id })
    }
    const byId = new Map([...rows.values()].map(e => [e.id, e]))
    let budget = 300
    for (const f of findActFolds(shows)) {
      if (f.why === 'check') {
        out.actToCheck++
        if (out.samples.length < 130) out.samples.push(`act to check: ${f.from.title} ${f.from.start.slice(0, 10)} (${f.from.source}) vs ${f.into.title} ${f.into.start.slice(0, 10)}`)
        continue
      }
      if (budget-- <= 0) break
      out.actFolded++
      if (out.samples.length < 130) out.samples.push(`act fold: ${f.from.title} ${f.from.start.slice(0, 16)} -> ${f.into.title} ${f.into.start.slice(0, 16)}`)
      if (dry) continue
      const from = byId.get(f.from.id), into = byId.get(f.into.id)
      const links: Record<string, string> = {}
      for (const k of ['gigsberg_affiliate_url', 'gigsberg_url', 'stubhub_url', 'see_tickets_affiliate_url']) if (from?.[k] && !into?.[k]) links[k] = from[k]
      await db.from('events').update({ ...links, updated_at: now }).eq('id', f.into.id)
      await db.from('events').update({ merged_into: f.into.id, updated_at: now }).eq('id', f.from.id)
      for (const t of ['gigsberg_catalogue_events', 'stubhub_catalogue_events', 'see_tickets_catalogue_events', 'ttd_catalogue']) await db.from(t).update({ matched_event_id: f.into.id }).eq('matched_event_id', f.from.id)
    }
  }
  }

  if (want(10)) {
  // 10. A local listing describing a different production of the act from the one on sale (24 Dec 2026, PAW Patrol
  //     Live! Birmingham: the tourist board still describes "The Great Pirate Adventure", Ticketmaster sells "Heroes
  //     Unite"). The description is removed rather than left wrong; the page keeps its title, date and booking link.
  //     Rule and tests: src/lib/localFacts.ts.
  {
    const { data: locals } = await db.from('events').select('id, title, description, start_date')
      .like('source', '%\\_council').gt('start_date', now).is('merged_into', null).in('status', ['upcoming', 'on_sale', 'sold_out'])
      .or('description.ilike.%“%,description.ilike.%"%').limit(3000)
    for (const e of ((locals ?? []) as Loose[]).filter(r => quotedSubtitles(String(r.description)).length > 0).slice(0, 400)) {
      const act = String(e.title).replace(/[!?.]+$/, '').trim()
      if (act.length < 4) continue
      const from = new Date(Date.parse(e.start_date) - 150 * 86_400_000).toISOString(), to = new Date(Date.parse(e.start_date) + 150 * 86_400_000).toISOString()
      const { data: sellers } = await db.from('events').select('title').or('source.is.null,source.eq.see_tickets')
        .ilike('title', `${act.replace(/[%_]/g, '')}%`).gte('start_date', from).lte('start_date', to).is('merged_into', null).limit(50)
      const stale = staleSubtitle(String(e.description), String(e.title), ((sellers ?? []) as Loose[]).map(r => String(r.title)))
      if (!stale) continue
      out.descriptionsDropped++
      if (out.samples.length < 140) out.samples.push(`description dropped: ${e.title} ${String(e.start_date).slice(0, 10)} (describes "${stale}")`)
      if (!dry) await db.from('events').update({ description: null, updated_at: now }).eq('id', e.id)
    }
  }
  }

  if (want(11)) {
  // 11. Date-only local listings: the start time from the booking page they link to, when that page states it for the
  //     same show and day in schema.org markup (Zimmer vs Williams, Nottingham, 27 Dec: no time on our page). Never a
  //     guess; robots.txt and Crawl-delay respected; each listing is looked at once a fortnight at most.
  {
    const { data: rows } = await db.from('events').select('id, title, start_date, source_url, own_ticket_url, details')
      .like('source', '%\\_council').gt('start_date', now).is('merged_into', null).in('status', ['upcoming', 'on_sale', 'sold_out'])
      .not('own_ticket_url', 'is', null).order('start_date').limit(4000)
    const fortnightAgo = Date.now() - 14 * 86_400_000
    const isMidnight = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }) === '00:00'
    const host = (u: string | null) => { try { return u ? new URL(u).hostname : '' } catch { return '' } }
    const due = ((rows ?? []) as Loose[]).filter(r => isMidnight(r.start_date) && host(r.own_ticket_url) && host(r.own_ticket_url) !== host(r.source_url)
      && !/(^|\.)(prf\.hn|awin1\.com|bit\.ly|datathistle\.com)$/.test(host(r.own_ticket_url))
      && !(r.details?.booking_time_checked_at && Date.parse(r.details.booking_time_checked_at) > fortnightAgo)).slice(0, 30)
    const robotsByHost = new Map<string, { rules: ReturnType<typeof parseRobots>; last: number }>()
    const started = Date.now()
    for (const r of due) {
      if (Date.now() - started > 60_000) break
      const h = host(r.own_ticket_url)
      let rb = robotsByHost.get(h)
      if (!rb) {
        const txt = await fetch(`https://${h}/robots.txt`, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TheShowFinderBot/1.0; +https://theshowfinder.com)' }, signal: AbortSignal.timeout(8000) }).then(x => x.ok ? x.text() : '').catch(() => '')
        rb = { rules: parseRobots(txt), last: 0 }
        robotsByHost.set(h, rb)
      }
      const u = new URL(r.own_ticket_url)
      if (!robotsAllows(rb.rules, u.pathname + u.search)) continue
      const wait = Math.min(rb.rules.crawlDelaySec ?? 1, 10) * 1000 - (Date.now() - rb.last)
      if (wait > 0) await new Promise(res => setTimeout(res, wait))
      rb.last = Date.now()
      out.bookingTimesChecked++
      const html = await fetch(r.own_ticket_url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TheShowFinderBot/1.0; +https://theshowfinder.com)', Accept: 'text/html' }, signal: AbortSignal.timeout(10_000) }).then(x => x.ok ? x.text() : '').catch(() => '')
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(r.start_date))
      const start = html ? timeFromBookingPage(html, r.title, day) : null
      const details = { ...(r.details ?? {}), booking_time_checked_at: now, ...(start ? { time_source: 'booking-page' } : {}) }
      if (start) {
        out.bookingTimesSet++
        if (out.samples.length < 140) out.samples.push(`booking-page time: ${r.title} ${day} -> ${start.slice(11, 16)} UTC (${h})`)
      }
      if (!dry) await db.from('events').update({ ...(start ? { start_date: start } : {}), details, updated_at: now }).eq('id', r.id)
    }
  }
  }

  if (want(12)) {
  // 12. A seller's cancellation beats a tourism listing (26 Dec 2026: Trainspotting the Musical, Theatre Royal
  //     Nottingham - all 8 Ticketmaster performances cancelled, Visit Nottinghamshire still listing it, our copy live).
  //     Rules in src/lib/sellerCancellations.ts. Up to 200 a night.
  {
    const { data: local } = await db.from('events').select('title, venue_id, start_date').like('source', '%\\_council')
      .gt('start_date', now).is('merged_into', null).in('status', ['upcoming', 'on_sale', 'sold_out']).limit(20000)
    const venues = [...new Set(((local ?? []) as Loose[]).map(r => r.venue_id).filter(Boolean))]
    const rows: CancelRow[] = []
    for (let i = 0; i < venues.length; i += 150) {
      const { data } = await db.from('events').select('id, title, venue_id, start_date, status, source')
        .in('venue_id', venues.slice(i, i + 150)).gt('start_date', now).is('merged_into', null).limit(20000)
      rows.push(...((data ?? []) as CancelRow[]))
    }
    const ids = cancelledBySeller(rows).slice(0, 200)
    for (const id of ids) {
      const r = rows.find(x => x.id === id)!
      out.councilCancelledBySeller++
      if (out.samples.length < 150) out.samples.push(`cancelled by seller: ${r.title} ${r.start_date.slice(0, 10)}`)
      if (!dry) await db.from('events').update({ status: 'cancelled', updated_at: now }).eq('id', id)
    }
  }
  }

  if (want(13)) {
  // 13. Seller listings first (Chris, 28 Dec 2026): a possible duplicate in the listings check where one listing has a
  //     ticket seller's link and the other has none (same venue, same UK day) - the one without folds into the seller's.
  //     Pairs whose listings are past, folded or cancelled are closed. Rules in src/lib/sellerFirst.ts.
  {
    const cols = 'id, venue_id, start_date, merged_into, status, tickets_url, see_tickets_affiliate_url, gigsberg_affiliate_url, stubhub_url, ttd_url, viagogo_url, gigsberg_url'
    const { data: open } = await db.from('listing_quality_issues').select('id, event_id, other_event_id')
      .eq('status', 'open').eq('kind', 'near_duplicate').not('other_event_id', 'is', null).limit(5000)
    const issues = (open ?? []) as Array<{ id: string; event_id: string; other_event_id: string }>
    const ids = [...new Set(issues.flatMap(i => [i.event_id, i.other_event_id]))]
    const byId = new Map<string, PairRow>()
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await db.from('events').select(cols).in('id', ids.slice(i, i + 200))
      for (const r of (data ?? []) as PairRow[]) byId.set(r.id, r)
    }
    const nowMs = Date.parse(now)
    const folded = new Set<string>()
    for (const i of issues) {
      const d = decidePair(byId.get(i.event_id) ?? null, byId.get(i.other_event_id) ?? null, nowMs)
      if (d.action === 'review') continue
      if (d.action === 'close') {
        out.pairsClosed++
        if (!dry) await db.from('listing_quality_issues').update({ status: 'ok', reviewed_at: now }).eq('id', i.id)
        continue
      }
      if (folded.has(d.keep) || folded.has(d.fold)) continue   // a chain: decided on the next night with fresh rows
      folded.add(d.fold)
      out.pairsFolded++
      if (out.samples.length < 160) out.samples.push(`seller first: folded ${d.fold} into ${d.keep}`)
      if (dry) continue
      await db.from('events').update({ merged_into: d.keep, updated_at: now }).eq('id', d.fold).is('merged_into', null)
      await db.from('listing_quality_issues').update({ status: 'hidden', reviewed_at: now }).eq('id', i.id)
    }
  }
  }

  if (!dry && (out.pairsFolded || out.councilCancelledBySeller || out.merged || out.statusFixed || out.headlinesDropped || out.daysFolded || out.factsAdded || out.timesFixed || out.timesResolved || out.kickoffsSet || out.fixturesFolded || out.actFolded || out.descriptionsDropped || out.bookingTimesSet || out.datesFollowed || out.linksUnmatched || out.venuesFixed)) {
    refreshPage('/events/[slug]', 'page')
    refreshPage('/cities/[city]', 'page')
    refreshPage('/')
    refreshSitemap()   // folded copies now redirect: they must leave the sitemap the same morning
  }
  // Checked, not assumed (Chris, 23 Dec 2026): count again after the fixes. Anything not at 0 is emailed now, and it
  // shows in Admin -> Health and the Monday report until it is.
  const after = dry ? before : await readInvariants()
  const verify = before && after ? beforeAfterLines(before, after) : ['site_invariants not available (run migration 152)']
  const left = invariantIssues(after)
  if (!dry && !only && left.length) {
    await alertAdmin(`Facts check: ${left.length} rule${left.length === 1 ? '' : 's'} not at 0`, [
      'The overnight facts check ran, then counted again. These are not fixed yet:', '', ...left.map(i => `- ${i.message}`),
      '', 'Before -> after:', ...verify, '', 'Details: Admin -> Health.',
    ])
  }
  return NextResponse.json({ success: true, dry, steps: stepsParam ?? 'all', ...out, verify, invariantsAfter: after })
}

export const GET = withJobRun('facts-check', handleGet)
