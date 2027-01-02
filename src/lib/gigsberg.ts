import { createAdminClient } from '@/lib/supabase/admin'
import { LIVE_EVENT_STATUSES } from '@/lib/listedEvents'
import { londonDay } from '@/lib/performanceIdentity'
import { sellerWritesOn } from '@/lib/sellerJobs'

type DbClient = ReturnType<typeof createAdminClient>

// ── Gigsberg Seller API types ────────────────────────────────────────────────

interface GigsbergListing {
  id: number
  event_id: number
  category_id: number
  block: string | null
  row: string | null
  price: number
  currency_id: number
  quantity: number
  tickets_sold: number
  active: boolean
}

interface GigsbergListingSearchResponse {
  items: GigsbergListing[]
  nextPage: string | null
}

// ── Config ──────────────────────────────────────────────────────────────────

const GIGSBERG_BASE   = 'https://api.gigsberg.com/v1'
const RATE_LIMIT_MS     = 150

function sleep(ms: number) {
  return new Promise(r => setTimeout(r, ms))
}

// ── Auth ────────────────────────────────────────────────────────────────────

async function authenticate(): Promise<string> {
  const userId = process.env.GIGSBERG_USER_ID
  const apiKey = process.env.GIGSBERG_API_KEY
  if (!userId || !apiKey) {
    throw new Error('Missing GIGSBERG_USER_ID or GIGSBERG_API_KEY environment variables')
  }

  const res = await fetch(`${GIGSBERG_BASE}/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ userId, apiKey }).toString(),
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`Gigsberg auth failed: HTTP ${res.status}`)

  const json = await res.json() as { jwt?: string }
  if (!json.jwt) throw new Error('Gigsberg auth response missing jwt')
  return json.jwt
}

// ── Listings ────────────────────────────────────────────────────────────────

// nextPage is a full URL carrying the next after_id as a query param;
// we just read that param back out rather than assuming its shape.
function parseAfterId(nextPage: string): number | null {
  try {
    const v = new URL(nextPage).searchParams.get('after_id')
    return v !== null ? Number(v) : null
  } catch {
    return null
  }
}

async function fetchAllListings(jwt: string): Promise<GigsbergListing[]> {
  const all: GigsbergListing[] = []
  let afterId = 0

  for (;;) {
    const res = await fetch(`${GIGSBERG_BASE}/listing/search`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${jwt}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ after_id: afterId, per_page: 5000 }),
      cache: 'no-store',
    })
    if (!res.ok) throw new Error(`Gigsberg listing/search failed: HTTP ${res.status}`)

    const json = await res.json() as GigsbergListingSearchResponse
    all.push(...(json.items ?? []))

    if (!json.nextPage) break
    const nextAfterId = parseAfterId(json.nextPage)
    if (nextAfterId === null || nextAfterId === afterId) break  // guard against a malformed cursor looping forever
    afterId = nextAfterId
    await sleep(RATE_LIMIT_MS)
  }

  return all
}

// Slug text is ignored by Gigsberg's public ticket pages — only the trailing
// show-{id} matters — so this generic form works for every event without
// needing the event's real slug.
function buildTicketUrl(eventId: number): string {
  return `https://gigsberg.com/tickets/tickets/tickets-tickets/show-${eventId}`
}

// ── Which page a listing is for ──────────────────────────────────────────────

interface CatalogueLink { id: string; name: string; venue: string | null; event_date: string; matched_event_id: string | null; match_status: string }
type Place = { kind: 'matched'; eventId: string } | { kind: 'not_in_catalogue' | 'no_page' | 'another_day'; row?: CatalogueLink }

/**
 * The same Gigsberg event is in the Gigsberg catalogue, and the shared rules have already said which page it is
 * (sellerJobs.ts). Nothing is matched here a second time.
 */
async function placeListings(db: DbClient, ids: number[]): Promise<Map<number, Place>> {
  const rows = new Map<number, CatalogueLink>(), starts = new Map<string, string>(), out = new Map<number, Place>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from('gigsberg_catalogue_events').select('id, name, venue, event_date, matched_event_id, match_status').in('id', ids.slice(i, i + 200)) as unknown as { data: CatalogueLink[] | null; error: { message: string } | null }
    if (error) throw new Error(`Gigsberg catalogue not read: ${error.message}`)
    for (const r of data ?? []) rows.set(Number(r.id), r)
  }
  const linked = (r: CatalogueLink) => !!r.matched_event_id && ['auto_matched', 'approved_existing', 'approved_new'].includes(r.match_status)
  const pages = [...new Set([...rows.values()].filter(linked).map(r => r.matched_event_id!))]
  for (let i = 0; i < pages.length; i += 200) {
    const { data, error } = await db.from('events').select('id, start_date').in('id', pages.slice(i, i + 200)).in('status', LIVE_EVENT_STATUSES) as unknown as { data: Array<{ id: string; start_date: string }> | null; error: { message: string } | null }
    if (error) throw new Error(`events fetch failed: ${error.message}`)
    for (const e of data ?? []) starts.set(e.id, e.start_date)
  }
  for (const id of ids) {
    const row = rows.get(id), start = starts.get(row?.matched_event_id ?? '')
    out.set(id, !row ? { kind: 'not_in_catalogue' } : !linked(row) || !start ? { kind: 'no_page', row } : londonDay(start) !== row.event_date ? { kind: 'another_day', row } : { kind: 'matched', eventId: row.matched_event_id! })
  }
  return out
}

// ── Sync logging (mirrors the sync_log/sync_state pattern used by the
//    Ticketmaster sync in src/lib/ticketmaster.ts, in dedicated tables since
//    a single-pass run doesn't fit sync_log's per-city shape) ────────────────

async function updateSyncState(db: DbClient, fields: Record<string, unknown>): Promise<void> {
  try {
    await db.from('gigsberg_sync_state').update(fields).eq('id', 1)
  } catch (err) {
    console.error('[gigsberg] sync_state update failed (non-fatal):', err)
  }
}

async function logRun(
  db: DbClient,
  run: {
    startedAt: string
    listingsFetched: number
    eventsMatched: number
    eventsUpdated: number
    eventsUnmatched: number
    eventsCleared: number
    status: 'ok' | 'error'
    error?: string
  },
): Promise<void> {
  try {
    await db.from('gigsberg_sync_log').insert({
      started_at:       run.startedAt,
      completed_at:     new Date().toISOString(),
      listings_fetched: run.listingsFetched,
      events_matched:   run.eventsMatched,
      events_updated:   run.eventsUpdated,
      events_unmatched: run.eventsUnmatched,
      events_cleared:   run.eventsCleared,
      status:           run.status,
      error:            run.error ?? null,
    })
  } catch (err) {
    console.error('[gigsberg] sync_log write failed (non-fatal):', err)
  }
}

// ── Public result type ───────────────────────────────────────────────────────

export interface GigsbergSyncResult {
  listingsFetched:  number
  sellableListings: number
  uniqueGigsbergEvents: number
  matched:          number
  updated:          number
  unmatched:        number
  cleared:          number
  unmatchedSample:  Array<{ gigsbergEventId: number; name: string; venue: string; date: string; reason: string }>
  // Counts by reason across ALL unmatched events, not just the capped sample.
  unmatchedByReason: { not_in_catalogue: number; no_page: number; another_day: number }
  /** True until the seller imports are switched on: links that no longer sell come off, none is put on or moved. */
  reportOnly:       boolean
  errors:           number
  durationMs:       number
}

// ── Main entry point ─────────────────────────────────────────────────────────

export async function syncGigsbergTickets(): Promise<GigsbergSyncResult> {
  const t0 = Date.now()
  const startedAt = new Date().toISOString()
  const db = createAdminClient()

  await updateSyncState(db, { status: 'running', last_started_at: startedAt })

  try {
    console.log('[gigsberg] Authenticating…')
    const jwt = await authenticate()

    console.log('[gigsberg] Fetching listings…')
    const listings = await fetchAllListings(jwt)
    console.log(`[gigsberg] Fetched ${listings.length} listing(s)`)

    const sellable = listings.filter(l => l.active && l.quantity > l.tickets_sold)
    const sellableEventIds = [...new Set(sellable.map(l => l.event_id))]
    console.log(`[gigsberg] ${sellable.length} sellable listing(s) across ${sellableEventIds.length} unique event(s)`)

    const { data: linksNow, error: linksErr } = await db.from('gigsberg_event_links').select('event_id, gigsberg_event_id') as unknown as { data: Array<{ event_id: string; gigsberg_event_id: string }> | null; error: { message: string } | null }
    if (linksErr) throw new Error(`gigsberg_event_links not read: ${linksErr.message}`)
    const existing = linksNow ?? []
    // An account that sold everything overnight is possible; an empty answer is far more often a broken one.
    if (!sellableEventIds.length && existing.length > 5) throw new Error(`Gigsberg returned no sellable listing while ${existing.length} events carry one: nothing changed`)

    const reportOnly = !sellerWritesOn(), places = await placeListings(db, sellableEventIds)
    let matched = 0, updated = 0, unmatched = 0, cleared = 0, errors = 0
    const unmatchedByReason: GigsbergSyncResult['unmatchedByReason'] = { not_in_catalogue: 0, no_page: 0, another_day: 0 }
    const unmatchedSample: GigsbergSyncResult['unmatchedSample'] = []
    const fail = (what: string, message: string) => { errors++; console.error(`[gigsberg] ${what}: ${message}`) }

    // ── Links that must come off: no longer sold, or the catalogue has the listing on another page ──
    const linkOn = new Map(existing.map(l => [l.event_id, l.gigsberg_event_id]))
    for (const link of existing) {
      const place = places.get(Number(link.gigsberg_event_id))
      const elsewhere = place?.kind === 'matched' && place.eventId !== link.event_id
      if (place && (!elsewhere || reportOnly)) continue
      const { error: clearErr } = await db.from('events').update({ gigsberg_url: null }).eq('id', link.event_id)
      if (clearErr) { fail(`gigsberg_url not cleared on event ${link.event_id}`, clearErr.message); continue }
      const { error: dropErr } = await db.from('gigsberg_event_links').delete().eq('event_id', link.event_id)
      if (dropErr) { fail(`link record of event ${link.event_id} not removed`, dropErr.message); continue }
      linkOn.delete(link.event_id)
      cleared++
    }

    // ── Links that are right, one per page: the one it has, else the lowest id ──
    for (const id of [...sellableEventIds].sort((a, b) => a - b)) {
      const place = places.get(id)!
      if (place.kind !== 'matched') {
        unmatched++; unmatchedByReason[place.kind]++
        if (unmatchedSample.length < 20) unmatchedSample.push({ gigsbergEventId: id, name: place.row?.name ?? '', venue: place.row?.venue ?? '', date: place.row?.event_date ?? '', reason: place.kind })
        continue
      }
      matched++
      const has = linkOn.get(place.eventId)
      if (reportOnly || (has && has !== String(id))) continue
      const url = buildTicketUrl(id)
      // This is a provider listing, not a TheShowFinder-owned checkout. Keep it in the provider-specific column so the
      // public event page can wrap it with GIGSBERG_AFFILIATE_TEMPLATE.
      const { error: evErr } = await db.from('events').update({ gigsberg_url: url }).eq('id', place.eventId)
      if (evErr) { fail(`gigsberg_url not set on event ${place.eventId}`, evErr.message); continue }
      const { error: linkErr } = await db.from('gigsberg_event_links').upsert({ event_id: place.eventId, gigsberg_event_id: String(id), ticket_url: url, updated_at: new Date().toISOString() }, { onConflict: 'event_id' })
      if (linkErr) { fail(`link record of event ${place.eventId} not written`, linkErr.message); continue }
      linkOn.set(place.eventId, String(id))
      updated++
    }

    const durationMs = Date.now() - t0
    console.log(`[gigsberg] ── Sync complete in ${(durationMs / 1000).toFixed(1)}s ──`)
    console.log(`[gigsberg]    listings=${listings.length} sellable=${sellable.length} matched=${matched} updated=${updated} unmatched=${unmatched} cleared=${cleared}`)

    await logRun(db, {
      startedAt,
      listingsFetched:  listings.length,
      eventsMatched:    matched,
      eventsUpdated:    updated,
      eventsUnmatched:  unmatched,
      eventsCleared:    cleared,
      status:           errors ? 'error' : 'ok',
      ...(errors ? { error: `${errors} link(s) not written` } : {}),
    })
    await updateSyncState(db, {
      status:                'idle',
      last_completed_at:     new Date().toISOString(),
      total_listings_synced: listings.length,
    })

    return {
      listingsFetched:      listings.length,
      sellableListings:     sellable.length,
      uniqueGigsbergEvents: sellableEventIds.length,
      matched,
      updated,
      unmatched,
      cleared,
      unmatchedSample,
      unmatchedByReason,
      reportOnly,
      errors,
      durationMs,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[gigsberg] Fatal error:', message)
    await logRun(db, {
      startedAt,
      listingsFetched:  0,
      eventsMatched:    0,
      eventsUpdated:    0,
      eventsUnmatched:  0,
      eventsCleared:    0,
      status:           'error',
      error:            message,
    })
    await updateSyncState(db, { status: 'error', last_completed_at: new Date().toISOString() })
    throw err
  }
}
