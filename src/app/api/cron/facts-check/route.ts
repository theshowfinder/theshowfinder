import { NextResponse } from 'next/server'
import { refreshPage, refreshSitemap } from '@/lib/refreshPage'
import { createAdminClient } from '@/lib/supabase/admin'
import { withJobRun } from '@/lib/jobRuns'
import { cancelledByTitle, postponedByTitle } from '@/lib/ticketmasterStatus'
import { planFestivals, type DayRow } from '@/lib/multiDay'
import { listingFacts } from '@/lib/listingFacts'
import { decideEventTime, type TimeClaim } from '@/lib/timeResolve'
import { matchFixtures, type PlFixture, type PlTeam, type ShowRow } from '@/lib/plFixtures'
import { londonToUtcIso } from '@/lib/feedImportRules'
import { isTownOnlyVenue, venueFromTitle } from '@/lib/townOnlyVenue'
import { findSameVenueInCity } from '@/lib/venueAlias'
import { invariantIssues, beforeAfterLines } from '@/lib/invariants'
import { alertAdmin } from '@/lib/adminAlert'
import { quotedSubtitles, staleSubtitle, timeFromBookingPage } from '@/lib/localFacts'
import { parseRobots, robotsAllows } from '@/lib/localEventParsing'
import { cancelledBySeller, type CancelRow } from '@/lib/sellerCancellations'
import { statusChange } from '@/lib/statusHold'
import { sameBuilding } from '@/lib/performanceIdentity'
import { foldFestival, foldPage, mergeWritesOn } from '@/lib/eventMerge'
import { everyRow } from '@/lib/everyRow'
import { LIVE_EVENT_STATUSES } from '@/lib/listedEvents'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

// Nightly facts check (06:40 UTC, after the imports; Chris, 18 Dec 2026: "always factual ... always monitoring").
// Fixes only what is certain, and reports the rest through the health panel and alert email (factsCheck.ts):
//  Which pages are one performance is decided in one place, the merge job (src/lib/mergePlan.ts), since Stage 3D (2 Jan
//  2027). Steps 1, 6, 7 and 9 and the folding in step 13 had rules of their own (title and time only; "the earlier time is
//  doors"; the nearest start of the same act; the one with a seller wins) and undid each other. Dates a seller moves are
//  followed by the seller matchers (src/lib/sellerJobs.ts). The numbers left keep their meaning.
//  2. A live listing whose own title says CANCELLED or POSTPONED gets that status.
//  3. A headline news story whose shows are all past, cancelled or gone stops being a headline.
//  4. Multi-day events (Chris, 21 Dec 2026): the days and passes of one event at one venue are folded onto one page,
//     the first day still to come (src/lib/multiDay.ts). Re-picked every night, so when day 1 is over day 2 takes over.
//     Seller links are not carried over: each day keeps its own tickets, which the kept page lists.
//  5. Facts from the seller's listing (Chris, 21 Dec 2026: raise pages to the bar with real facts): the See Tickets row
//     matched to a show gives its support act, an age limit and a doors time the show did not have yet
//     (src/lib/listingFacts.ts). Only fills gaps, never overwrites. Up to 800 shows a night until all are done.
//  8. Shows filed under a town-only venue ("Bath", "Sheffield": 544 shows) whose title names a venue we already have
//     ("... at Komedia Bath", "... at The Mission Theatre") move to that venue. Never creates venues.
// ?dry=1 reports without changing anything.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any
/** Long id lists in parts: 1,000 ids in one request is too long an address and silently returns nothing. */
const inChunks = async <T,>(ids: string[], read: (part: string[]) => Promise<T[]>) => { const out: T[] = []; for (let i = 0; i < ids.length; i += 150) out.push(...await read(ids.slice(i, i + 150))); return out }

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const dry = new URL(request.url).searchParams.get('dry') === '1'
  const db = createAdminClient() as Loose
  const now = new Date().toISOString()
  // What joins pages or takes one off sale waits for the same switch as the merge job; the rest of the check is as before.
  const identityWrites = mergeWritesOn() && !dry
  const out = { reportOnly: false, statusFixed: 0, headlinesDropped: 0, daysFolded: 0, daysReopened: 0, daysToCheck: 0, factsAdded: 0, timesResolved: 0, timesPending: 0, timeReports: 0, kickoffsSet: 0, fixturesFolded: 0, fixturesToCheck: 0, kickoffsChecked: 0, descriptionsDropped: 0, bookingTimesSet: 0, bookingTimesChecked: 0, venuesFixed: 0, councilCancelledBySeller: 0, pairsClosed: 0, samples: [] as string[] }
  out.reportOnly = !identityWrites
  // ?steps=6,8 runs only those steps (the 3-hourly freshness run); default is every step.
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
      const shows: Array<ShowRow & { details: Loose; venue: Loose }> = []
      const seen = new Set<string>()
      for (const pattern of ['% vs %', '% v %']) {
        for (let from = 0; from < 20000; from += 1000) {
          const { data } = await db.from('events').select('id, title, start_date, source, details, tickets_url, see_tickets_affiliate_url, gigsberg_affiliate_url, stubhub_url, venue:venues(id, name, city, postcode, lat, lng)')
            .ilike('title', pattern).gt('start_date', now).lt('start_date', horizon).is('merged_into', null).in('status', ['upcoming', 'on_sale', 'sold_out'])
            .order('id').range(from, from + 999)
          for (const e of (data ?? []) as Loose[]) {
            if (seen.has(e.id)) continue
            seen.add(e.id)
            shows.push({ id: e.id, title: e.title, start_date: e.start_date, source: e.source, details: e.details, venue: e.venue, sellers: [e.tickets_url, e.see_tickets_affiliate_url, e.gigsberg_affiliate_url, e.stubhub_url].filter(Boolean).length })
          }
          if ((data ?? []).length < 1000) break
        }
      }
      const byId = new Map(shows.map(s => [s.id, s]))
      const hidden = new Set((await everyRow<{ event_id: string }>(db, 'listing_hides', 'event_id', 'hidden pages', undefined, 'event_id')).map(h => h.event_id))
      for (const m of matchFixtures(boot.teams ?? [], fixtures, shows.filter(s => !hidden.has(s.id)))) {
        out.kickoffsChecked++
        kickoffLocked.add(m.keep.id)
        if (m.move) { out.kickoffsSet++; if (out.samples.length < 60) out.samples.push(`kick-off: ${m.keep.title} ${m.keep.start_date} -> ${m.kickoff} (Premier League)`) }
        // The league says it is one match; both pages must still be at one ground.
        const ground = byId.get(m.keep.id)?.venue
        const fold = m.fold.filter(f => { const v = byId.get(f.id)?.venue, yes = !!v && !!ground && ['venue', 'name', 'postcode'].includes(sameBuilding(ground, v) ?? ''); if (!yes) { out.fixturesToCheck++; if (out.samples.length < 60) out.samples.push(`fixture to check, another ground: ${f.title} ${f.start_date} -> ${m.keep.title} ${m.kickoff}`) } return yes })
        if (!identityWrites) for (const f of fold) { out.fixturesFolded++; if (out.samples.length < 60) out.samples.push(`fixture, report only: ${f.title} ${f.start_date} -> ${m.keep.title} ${m.kickoff}`) }
        if (dry) continue
        const details = { ...(byId.get(m.keep.id)?.details ?? {}), kickoff_source: 'premier-league', kickoff_fixture: m.fixtureId, kickoff_checked_at: now }
        await db.from('events').update({ ...(m.move ? { start_date: m.kickoff, doors_time: null } : {}), details, updated_at: now }).eq('id', m.keep.id)
        if (identityWrites) for (const f of fold) {
          const as = (x: ShowRow, start: string) => ({ id: x.id, title: x.title, start_date: start, venue_id: byId.get(x.id)?.venue?.id ?? null })
          const why = await foldPage(db, as(m.keep, m.kickoff), as(f, f.start_date))
          if (why) out.fixturesToCheck++; else out.fixturesFolded++
          if (out.samples.length < 60) out.samples.push(`fixture ${why ? `left alone, ${why}` : 'fold'}: ${f.title} ${f.start_date} -> ${m.keep.title} ${m.kickoff}`)
        }
      }
    } catch (err) {
      out.samples.push(`kick-offs: skipped (${(err as Error).message})`)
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
  // 4. Multi-day events: the explicit rule of multiDay.ts, apart from the merge job's. It writes only when EVENT_MERGE is live,
  //    like every other join; until then it says what it would do. Hidden pages and a person's decisions are left alone.
  {
    const since = new Date(Date.now() - 21 * 86_400_000).toISOString()
    const rows = await everyRow<DayRow>(db, 'events', 'id, title, venue_id, start_date, merged_into, status', 'festival days', q => q.gt('start_date', since)
      .or('title.ilike.%day %,title.ilike.%day,title.ilike.%night %,title.ilike.%night,title.ilike.%pass%,title.ilike.%ticket%'))
    const hidden = new Set((await everyRow<{ event_id: string }>(db, 'listing_hides', 'event_id', 'hidden pages', undefined, 'event_id')).map(h => h.event_id))
    const settled = new Set((await everyRow<{ id: string; event_ids: string[] }>(db, 'event_merge_reviews', 'id, event_ids', 'earlier decisions', q => q.eq('status', 'merged'))).flatMap(r => r.event_ids))
    for (const plan of planFestivals(rows.filter(r => !hidden.has(r.id)), settled)) {
      const why = identityWrites ? await foldFestival(db, plan) : null
      if (why) { out.daysToCheck++; if (out.samples.length < 50) out.samples.push(`days left alone, ${why}: ${plan.keep.title}`); continue }
      out.daysFolded += plan.fold.length
      if (plan.keep.merged_into) out.daysReopened++
      if (out.samples.length < 50) out.samples.push(`${identityWrites ? 'days' : 'days, report only'}: ${plan.fold.map(f => f.title).join(', ') || 'nothing'} -> ${plan.keep.title}${plan.keep.merged_into ? ' (its page opens again)' : ''}`)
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
  // 12. A seller's cancellation reaches the tourism copies of that performance (src/lib/sellerCancellations.ts), and is
  //     recorded with who said it, so that only they can undo it. Up to 200 a night.
  {
    const cols = 'id, title, slug, source, source_url, ticketmaster_id, status, start_date, doors:doors_time, merged_into, is_addon, category, venue_id, details, tickets_url, see_tickets_affiliate_url'
    const local: Loose[] = await everyRow(db, 'events', 'id, venue_id', 'live council pages', q => q.like('source', '%\\_council').gt('start_date', now).is('merged_into', null).in('status', LIVE_EVENT_STATUSES))
    const ids = [...new Set(local.map(r => r.venue_id).filter(Boolean))] as string[], rows: Loose[] = []
    const places = new Map<string, Loose>((await inChunks(ids, c => everyRow<Loose>(db, 'venues', 'id, name, city, postcode, lat, lng', 'their venues', q => q.in('id', c)))).map(v => [v.id, v]))
    // Only venues where something is cancelled can matter.
    const offAt = [...new Set((await inChunks(ids, c => everyRow<Loose>(db, 'events', 'id, venue_id', 'cancelled shows', q => q.in('venue_id', c).gt('start_date', now).is('merged_into', null).eq('status', 'cancelled')))).map(r => r.venue_id as string))]
    rows.push(...await inChunks(offAt, c => everyRow<Loose>(db, 'events', cols, 'the shows there', q => q.in('venue_id', c).gt('start_date', now).is('merged_into', null))))
    const byId = new Map(rows.map(r => [r.id as string, r]))
    for (const c of cancelledBySeller(rows.map(r => ({ ...r, venue: places.get(r.venue_id), is_addon: !!r.is_addon, sport: r.category === 'sports', goneFromTicketmaster: !!r.details?.removed_from_ticketmaster_at, said: r.details?.status_said ?? null }) as CancelRow)).slice(0, 200)) {
      const r = byId.get(c.id)!
      const change = statusChange(r, 'cancelled', { source: c.source, by: c.by, via: 'feed', sold: !!(r.tickets_url || r.see_tickets_affiliate_url) }, now)
      if (!change.write) continue
      out.councilCancelledBySeller++
      if (out.samples.length < 150) out.samples.push(`cancelled by seller: ${r.title} ${r.start_date.slice(0, 16)} (${c.by})`)
      if (!identityWrites) continue
      const { error } = await db.from('events').update({ ...change.write, updated_at: now }).eq('id', c.id).eq('status', r.status)
      if (error) throw new Error(`cancelled by seller ${c.id}: ${error.message}`)
    }
  }
  }

  if (want(13)) {
  // 13. Questions from the listings check that answered themselves: a listing of the pair is past, folded or off sale.
  //     Whether two pages are one show is the merge job's to decide (mergePlan.ts) or a person's, not this job's.
  {
    const { data: open } = await db.from('listing_quality_issues').select('id, event_id, other_event_id')
      .eq('status', 'open').eq('kind', 'near_duplicate').not('other_event_id', 'is', null).limit(5000)
    const issues = (open ?? []) as Array<{ id: string; event_id: string; other_event_id: string }>
    const rows = await inChunks([...new Set(issues.flatMap(i => [i.event_id, i.other_event_id]))], c => everyRow<Loose>(db, 'events', 'id, status, start_date, merged_into', 'the pairs to check', q => q.in('id', c)))
    const open2 = new Set(rows.filter(r => !r.merged_into && LIVE_EVENT_STATUSES.includes(r.status) && r.start_date >= now).map(r => r.id))
    for (const i of issues) {
      if (open2.has(i.event_id) && open2.has(i.other_event_id)) continue
      out.pairsClosed++
      if (!dry) await db.from('listing_quality_issues').update({ status: 'ok', reviewed_at: now }).eq('id', i.id)
    }
  }
  }

  if (!dry && (out.councilCancelledBySeller && identityWrites || out.statusFixed || out.headlinesDropped || identityWrites && (out.daysFolded || out.daysReopened) || out.factsAdded || out.timesResolved || out.kickoffsSet || out.descriptionsDropped || out.bookingTimesSet || out.venuesFixed)) {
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
