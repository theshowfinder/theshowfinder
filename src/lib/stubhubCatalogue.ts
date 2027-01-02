// StubHub International event catalog (Impact catalog 17571): nightly import of UK shows. Putting them on our pages is
// sellerJobs.ts, as for every seller.
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllPages } from '@/lib/pagedFetch'
import { ukToday } from '@/lib/ukTime'

const CATALOG_ID = process.env.STUBHUB_IMPACT_CATALOG_ID || '17571'
const REMOVAL_GRACE_MS = 30 * 3_600_000
const MIN_FEED_SHARE = 0.7

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = { from: (table: string) => any }
type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

export type StubHubRow = {
  id: string; name: string; parent_name: string | null; category: string | null; labels: string[]
  event_start: string | null; event_date: string | null; event_time: string | null
  venue: string | null; city: string | null; url: string; min_price_usd: number | null; image_url: string | null
}

function credentials() {
  const sid = (process.env.IMPACT_ACCOUNT_SID ?? '').trim().replace(/^['"]|['"]$/g, '')
  const token = (process.env.IMPACT_AUTH_TOKEN ?? '').trim().replace(/^['"]|['"]$/g, '')
  if (!sid || !token) throw new Error('IMPACT_ACCOUNT_SID / IMPACT_AUTH_TOKEN not set')
  return { sid, auth: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64') }
}

/** StubHub's own event page on the UK site; the Impact tracking is added by the /out/sh hop. */
export function ukEventUrl(impactUrl: string): string | null {
  try {
    const dest = new URL(impactUrl).searchParams.get('u')
    if (!dest) return null
    const u = new URL(dest)
    if (!/(^|\.)stubhub\.[a-z.]+$/i.test(u.hostname) || !/\/event\/\d+/.test(u.pathname)) return null
    return `https://www.stubhub.co.uk${u.pathname}`
  } catch { return null }
}

/** One catalog item to a row, or null when it is not a future UK show. */
export function toRow(item: Record<string, unknown>): StubHubRow | null {
  let place: { country_code?: string; city_name?: string; venue_name?: string } = {}
  try { place = JSON.parse(String(item.Text1 ?? '{}')) } catch { return null }
  if ((place.country_code ?? '').toUpperCase() !== 'GB') return null
  const start = String(item.Text3 ?? '')
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(start)
  if (!m) return null
  const url = ukEventUrl(String(item.Url ?? ''))
  const id = String(item.CatalogItemId ?? '')
  if (!url || !id) return null
  const price = Number(item.CurrentPrice)
  return {
    id, name: String(item.Name ?? '').trim(), parent_name: String(item.ParentName ?? '').trim() || null,
    category: String(item.Category ?? '') || null, labels: Array.isArray(item.Labels) ? (item.Labels as unknown[]).map(String) : [],
    event_start: new Date(start).toISOString(), event_date: m[1], event_time: m[2] === '00:00' ? null : m[2],
    venue: place.venue_name?.trim() || null, city: place.city_name?.trim() || null, url,
    min_price_usd: Number.isFinite(price) && price > 0 ? price : null,
    image_url: String(item.ImageUrl ?? '') || null,
  }
}

export type StubHubSyncResult = {
  scanned: number; uk: number; complete: boolean; inserted: number; updated: number; errors: number
  gone: number; reappeared: number; moved?: number; durationMs: number; detail?: string
}

export async function syncStubHubCatalogue(options: { deadlineMs?: number } = {}): Promise<StubHubSyncResult> {
  const t0 = Date.now()
  const { sid, auth } = credentials()
  const deadline = options.deadlineMs ?? t0 + 200_000
  const rows = new Map<string, StubHubRow>()
  let scanned = 0
  let next: string | null = `/Mediapartners/${sid}/Catalogs/${CATALOG_ID}/Items?PageSize=1000&Page=1`
  const today = ukToday()
  while (next) {
    if (Date.now() > deadline) break
    const res = await fetch(`https://api.impact.com${next}`, { headers: { Authorization: auth, Accept: 'application/json' }, cache: 'no-store' })
    if (!res.ok) throw new Error(`Impact catalog returned ${res.status}: ${(await res.text()).slice(0, 200)}`)
    const body = await res.json() as { Items?: Record<string, unknown>[]; '@nextpageuri'?: string }
    for (const item of body.Items ?? []) {
      scanned++
      const row = toRow(item)
      if (row && row.event_date && row.event_date >= today) rows.set(row.id, row)
    }
    next = body['@nextpageuri'] || null
  }
  const complete = !next
  const db = createAdminClient() as unknown as Loose
  const ids = [...rows.keys()]
  const existing = new Map<string, Record<string, unknown>>()
  for (let i = 0; i < ids.length; i += 500) {
    const { data, error } = await db.from('stubhub_catalogue_events').select('id, name, parent_name, event_start, venue, city, url, min_price_usd, gone_at').in('id', ids.slice(i, i + 500))
    if (error) throw new Error(`Could not read stubhub_catalogue_events: ${error.message}`)
    for (const r of data ?? []) existing.set(r.id, r)
  }
  const now = new Date().toISOString()
  const result: StubHubSyncResult = { scanned, uk: rows.size, complete, inserted: 0, updated: 0, errors: 0, gone: 0, reappeared: 0, durationMs: 0 }
  const all = [...rows.values()]
  // Every row in an upsert must carry the same columns: PostgREST sends a missing key as NULL, so one changed row's
  // match_status in a batch blanked it for the other 199 and the whole batch failed on NOT NULL (800 errors a night,
  // 10-12 Nov 2026). Rows are written in one shape; changed ones are sent back for matching in a separate update.
  const moved: string[] = []
  for (let i = 0; i < all.length; i += 200) {
    const batch = all.slice(i, i + 200).map(r => {
      const old = existing.get(r.id)
      if (old?.gone_at) result.reappeared++
      if (old) result.updated++; else result.inserted++
      // A changed name / place / time sends the row back for matching.
      if (old && (old.name !== r.name || old.venue !== r.venue || old.city !== r.city || new Date(String(old.event_start)).getTime() !== new Date(r.event_start!).getTime())) moved.push(r.id)
      // Every row here is in today's catalog, so none is gone.
      return { ...r, last_seen_at: now, gone_at: null }
    })
    const { error } = await db.from('stubhub_catalogue_events').upsert(batch, { onConflict: 'id', ignoreDuplicates: false })
    if (error) { result.errors += batch.length; console.error('[stubhub] upsert failed:', error.message) }
  }
  for (let i = 0; i < moved.length; i += 200) {
    const { error } = await db.from('stubhub_catalogue_events').update({ match_status: 'pending', match_checked_at: null }).in('id', moved.slice(i, i + 200))
    if (error) { result.errors += Math.min(200, moved.length - i); console.error('[stubhub] re-match flag failed:', error.message) }
  }
  result.moved = moved.length
  // Rows the catalog has stopped listing: only after a complete read that looks whole, and unseen for a day+.
  if (complete) {
    const held = await fetchAllPages<{ id: string; last_seen_at: string }>((from, to) =>
      db.from('stubhub_catalogue_events').select('id, last_seen_at').gte('event_date', today).is('gone_at', null).order('id', { ascending: true }).range(from, to) as Page<{ id: string; last_seen_at: string }>)
    if (held.length > 100 && rows.size < held.length * MIN_FEED_SHARE) {
      result.detail = `catalog has ${rows.size} UK rows against ${held.length} held; looks incomplete, nothing removed`
    } else {
      const cutoff = Date.now() - REMOVAL_GRACE_MS
      const gone = held.filter(h => !rows.has(h.id) && new Date(h.last_seen_at).getTime() < cutoff).map(h => h.id)
      for (let i = 0; i < gone.length; i += 200) {
        const { error } = await db.from('stubhub_catalogue_events').update({ gone_at: now }).in('id', gone.slice(i, i + 200))
        if (error) { result.errors += Math.min(200, gone.length - i); console.error('[stubhub] removal flag failed:', error.message) } else result.gone += Math.min(200, gone.length - i)
      }
      // Pages created from a StubHub listing stay live when StubHub's feed drops it (16 Dec 2026). The feed is only part
      // of StubHub's stock and drops shows that are still on (Disney On Ice Manchester 17 Dec was marked "Cancelled").
      // The page keeps the StubHub search and any Gigsberg link, and leads with them. Only a real source marks cancelled.
    }
  } else {
    result.detail = 'time limit reached before the whole catalog was read; nothing removed'
  }
  result.durationMs = Date.now() - t0
  return result
}
