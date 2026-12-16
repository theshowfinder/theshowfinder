// What the follow emails are built from (moved out of the follow-alerts job, 16 Dec 2026, so the daily subscriber
// email uses exactly the same data): everyone's follows, with names, and the shows added in the last LOOKBACK_DAYS,
// plus acts newly added to festival line-ups. Throws if a query fails.
import { LOOKBACK_DAYS, type FollowRow, type NewShow } from '@/lib/follows'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

const PAGE = 1000
const MAX_EVENT_PAGES = 5

interface FollowDbRow { id: string; email: string; kind: 'artist' | 'venue'; target_id: string; last_notified_at: string }
interface NameRow { id: string; name: string; slug: string }
interface EventDbRow {
  id: string
  slug: string
  title: string
  start_date: string
  created_at: string
  tickets_url: string | null
  venue_id: string | null
  venue: { name: string | null; city: string | null } | null
  event_artists: { artist_id: string }[] | null
}

interface LineupDbRow {
  artist_id: string
  created_at: string
  events: { id: string; slug: string; title: string; start_date: string; tickets_url: string | null; venue_id: string | null; venue: { name: string | null; city: string | null } | null }
}

function lineupShow(l: LineupDbRow): NewShow {
  const e = l.events
  return {
    id: `${e.id}:${l.artist_id}`, slug: e.slug, title: e.title, startISO: e.start_date, createdISO: l.created_at,
    // no venueId: a line-up addition is news for the act's followers, not the venue's
    venueId: null, venueName: e.venue?.name ?? null, city: e.venue?.city ?? null,
    artistIds: [l.artist_id], ticketsUrl: e.tickets_url ?? null, lineup: true,
  }
}

// One entry per act per festival site (a festival sells weekend, day and kids'
// tickets as separate listings; the weekend ticket is the one to show), and
// none where the festival listing is itself new and already in the email.
function pickLineupShows(lineup: NewShow[], newShows: NewShow[]): NewShow[] {
  const already = new Set(newShows.flatMap(s => s.artistIds.map(a => `${s.id}:${a}`)))
  const best = new Map<string, NewShow>()
  for (const s of lineup) {
    if (already.has(s.id)) continue
    const key = `${s.artistIds[0]}:${s.venueName ?? ''}:${s.title.slice(0, 12).toLowerCase()}`
    const cur = best.get(key)
    const score = (x: NewShow) => (/weekend/i.test(x.title) ? 0 : 1)
    if (!cur || score(s) < score(cur) || (score(s) === score(cur) && s.startISO < cur.startISO)) best.set(key, s)
  }
  return [...best.values()]
}


export async function loadFollowData(db: Db, runISO: string): Promise<{ follows: FollowRow[]; shows: NewShow[] }> {
  const { data: followData, error: followError } = await db
    .from('follows')
    .select('id, email, kind, target_id, last_notified_at')
    .is('unsubscribed_at', null)
    .limit(10000)
  if (followError) {
    throw new Error(`follows query failed: ${followError.message}`)
  }
  const followRows = (followData ?? []) as FollowDbRow[]
  if (followRows.length === 0) return { follows: [], shows: [] }

  const artistIds = [...new Set(followRows.filter(f => f.kind === 'artist').map(f => f.target_id))]
  const venueIds = [...new Set(followRows.filter(f => f.kind === 'venue').map(f => f.target_id))]
  const names = new Map<string, NameRow>()
  for (let i = 0; i < artistIds.length; i += 200) {
    const { data } = await db.from('artists').select('id, name, slug').in('id', artistIds.slice(i, i + 200))
    for (const r of (data ?? []) as NameRow[]) names.set(`artist:${r.id}`, r)
  }
  for (let i = 0; i < venueIds.length; i += 200) {
    const { data } = await db.from('venues').select('id, name, slug').in('id', venueIds.slice(i, i + 200))
    for (const r of (data ?? []) as NameRow[]) names.set(`venue:${r.id}`, r)
  }

  const lookbackISO = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000).toISOString()
  const follows: FollowRow[] = []
  for (const f of followRows) {
    const n = names.get(`${f.kind}:${f.target_id}`)
    if (!n) continue // artist or venue no longer exists
    follows.push({
      id: f.id, email: f.email, kind: f.kind, targetId: f.target_id, targetName: n.name, targetSlug: n.slug,
      floorISO: f.last_notified_at > lookbackISO ? f.last_notified_at : lookbackISO,
    })
  }

  // Recently added shows still to come (the daily sync creates them).
  const shows: NewShow[] = []
  for (let page = 0; page < MAX_EVENT_PAGES; page++) {
    const { data, error } = await db
      .from('events')
      .select('id, slug, title, start_date, created_at, tickets_url, venue_id, venue:venues(name, city), event_artists(artist_id)')
      .gt('created_at', lookbackISO)
      .lte('created_at', runISO)
      .gte('start_date', runISO)
      .in('status', ['upcoming', 'on_sale'])
      .order('created_at', { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1)
    if (error) {
      throw new Error(`events query failed: ${error.message}`)
    }
    const rows = (data ?? []) as unknown as EventDbRow[]
    for (const e of rows) {
      shows.push({
        id: e.id, slug: e.slug, title: e.title, startISO: e.start_date, createdISO: e.created_at,
        venueId: e.venue_id, venueName: e.venue?.name ?? null, city: e.venue?.city ?? null,
        artistIds: (e.event_artists ?? []).map(a => a.artist_id),
        ticketsUrl: e.tickets_url ?? null,
      })
    }
    if (rows.length < PAGE) break
  }

  // Acts newly added to a festival line-up (festival-lineups job): the festival
  // is not a new show, but for someone following the act it is news.
  const followedArtistIds = [...new Set(follows.filter(f => f.kind === 'artist').map(f => f.targetId))]
  const lineupShows: NewShow[] = []
  for (let i = 0; i < followedArtistIds.length; i += 200) {
    const { data, error } = await db
      .from('event_artists')
      .select('artist_id, created_at, events!inner(id, slug, title, start_date, status, tickets_url, venue_id, venue:venues(name, city))')
      .eq('source', 'lineup')
      .in('artist_id', followedArtistIds.slice(i, i + 200))
      .gt('created_at', lookbackISO)
      .lte('created_at', runISO)
      .gte('events.start_date', runISO)
      .in('events.status', ['upcoming', 'on_sale'])
      .limit(2000)
    if (error) {
      console.error('[follow-alerts] line-up query failed (has migration 122 been run?)', error.message)
      break
    }
    for (const l of (data ?? []) as unknown as LineupDbRow[]) lineupShows.push(lineupShow(l))
  }
  shows.push(...pickLineupShows(lineupShows, shows))

  return { follows, shows }
}
