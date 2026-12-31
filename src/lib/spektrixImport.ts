// Runs the Spektrix venue import (rules in spektrixVenues.ts): reads each configured theatre's public Spektrix API,
// writes one row per permitted future performance, and reports every show it did not list and why.
//
// Stage 3B (31 Dec 2026). A performance is known by the theatre's own id for it, so a new page address, title or time
// updates the row we hold. Only the theatre saying "cancelled" cancels. A performance missing from a full read is
// reported and keeps its last confirmed status; a show whose dates could not be read is left alone. Each theatre is
// read, compared and reported on its own. Anything not read or not written makes the run "partial", never "ok".
import { createAdminClient } from '@/lib/supabase/admin'
import { parseSitemap } from './localEventParsing'
import { SPEKTRIX_VENUES, alreadyListed, cleanShowName, planShow, storedInstance, type SpektrixEvent, type SpektrixInstance, type SpektrixVenueConfig } from './spektrixVenues'
import { statusChange } from './statusHold'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = { from: (t: string) => any }
const UA = 'Mozilla/5.0 (compatible; TheShowFinderBot/1.0; +https://theshowfinder.com)'
const MAX_CANCEL_PER_RUN = 20

async function getJson<T>(url: string): Promise<{ data: T } | { why: string }> {
  let why = ''
  for (let attempt = 0; attempt < 2; attempt++) {   // one retry: a blip should not leave a show unchecked for a day
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000), cache: 'no-store' })
      if (res.ok) return { data: await res.json() as T }
      why = `HTTP ${res.status}`
    } catch (e) { why = e instanceof Error ? e.name : 'failed' }
  }
  return { why }
}
async function getText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000), cache: 'no-store' })
    return res.ok ? await res.text() : null
  } catch { return null }
}

export interface SpektrixVenueReport {
  client: string
  venue: string
  /** ok: all read and all written. partial: something was not, see the lists. failed: nothing could be done. */
  outcome: 'ok' | 'partial' | 'failed'
  ok: boolean
  showsOnSource: number         // shows with a future performance in the theatre's own system
  showsPermitted: number
  performancesOnSource: number  // future performances of permitted shows
  written: number               // rows added or changed
  unchanged: number
  alreadyListed: number         // performances a ticket seller already lists (not added twice)
  cancelled: number             // the theatre says this performance is cancelled
  readFailures: Array<{ show: string; why: string }>    // left exactly as they were
  writeFailures: Array<{ show: string; why: string }>
  notAttempted: number          // cancellations over the per-run limit: next run
  /** We hold it, the theatre was read in full, and it is not there. Not a cancellation: status unchanged. */
  notOnSource: string[]
  /** We hold it as cancelled or postponed; the theatre lists it as on. For a person: status unchanged. */
  onAtSourceButHeldOff: string[]
  notListed: Array<{ show: string; reason: string }>
  permissionNote?: string
  error?: string
}

type Row = { id: string; title: string; slug: string; description: string | null; category: string; image_url: string | null; own_ticket_url: string | null; start_date: string; status: string; source_url: string | null; merged_into: string | null; details: Record<string, unknown> | null }
type Kept = { client?: string; instance?: string; event?: string }   // details.spektrix: the ids, in full
const spektrixOf = (r: Row) => (r.details?.spektrix ?? {}) as Kept

/** Every future row of this theatre, whatever its status. Throws when it cannot be read: then nothing is touched. */
async function heldRows(db: Loose, source: string, now: number): Promise<Row[]> {
  const out: Row[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('events').select('id, title, slug, description, category, image_url, own_ticket_url, start_date, status, source_url, merged_into, details')
      .eq('source', source).gt('start_date', new Date(now - 86_400_000).toISOString()).order('id').range(from, from + 999)
    if (error) throw new Error(`could not read the rows we hold: ${error.message}`)
    out.push(...((data ?? []) as Row[]))
    if ((data ?? []).length < 1000) return out
  }
}

async function importVenue(db: Loose, cfg: SpektrixVenueConfig, dry: boolean, now: number): Promise<SpektrixVenueReport> {
  const report: SpektrixVenueReport = { client: cfg.client, venue: cfg.venueSlug, outcome: 'failed', ok: false, showsOnSource: 0, showsPermitted: 0, performancesOnSource: 0, written: 0, unchanged: 0, alreadyListed: 0, cancelled: 0, readFailures: [], writeFailures: [], notAttempted: 0, notOnSource: [], onAtSourceButHeldOff: [], notListed: [] }
  const { data: venue, error: venueError } = await db.from('venues').select('id').eq('slug', cfg.venueSlug).maybeSingle()
  if (venueError || !venue?.id) { report.error = venueError ? `could not read venue ${cfg.venueSlug}: ${venueError.message}` : `venue ${cfg.venueSlug} not found`; return report }
  const base = `https://system.spektrix.com/${cfg.client}/api/v3`
  const list = await getJson<SpektrixEvent[]>(`${base}/events`)
  const maps = await Promise.all(cfg.siteSitemaps.map(getText))
  const events = 'data' in list && Array.isArray(list.data) && list.data.length ? list.data : null
  if (!events || maps.some(m => !m)) { report.error = `could not read ${events ? 'the theatre sitemap' : `the Spektrix events list (${'why' in list ? list.why : 'empty'})`}; nothing changed`; return report }
  let held: Row[]
  try { held = await heldRows(db, cfg.source, now) } catch (e) { report.error = `${e instanceof Error ? e.message : e}; nothing changed`; return report }

  const by = `spektrix/${cfg.source}`, stamp = new Date(now).toISOString()
  const byFull = new Map<string, Row>(), byNumber = new Map<string, Row>()
  for (const r of held) {
    const at = storedInstance(r.source_url), full = spektrixOf(r).instance ?? at.full
    if (full) byFull.set(full, r)
    else if (at.number) byNumber.set(at.number, r)   // HOME rows stored before the full id was kept
  }
  const find = (instance: string) => byFull.get(instance) ?? byNumber.get(instance.match(/^\d+/)?.[0] ?? '')
  const line = (r: Row) => `${r.title} ${r.start_date.slice(0, 16)}`

  const pageUrls = maps.flatMap(m => parseSitemap(m as string).entries.map(e => e.url.replace(/^http:/, 'https:')))
  if (!cfg.requireThirdPartyFlag) report.permissionNote = 'this theatre\'s Spektrix has no third-party listing flag; its public main shows are listed as on its own site'
  const future = events.filter(e => e.lastInstanceDateTime && Date.parse(`${e.lastInstanceDateTime}Z`) > now - 86_400_000)
  report.showsOnSource = future.length

  const seen = new Set<string>()          // rows whose performance the theatre's system still has, listed by us or not
  const failedShows = new Set<string>(), readShows = new Set<string>()
  let cancels = 0
  for (const ev of future) {
    if (cfg.include && !cfg.include(ev)) { report.showsOnSource--; continue }   // films, exhibitions, talks: not counted
    let instances: SpektrixInstance[] = []
    if (ev.attribute_ThirdPartyListings === true || !cfg.requireThirdPartyFlag) {
      const got = await getJson<SpektrixInstance[]>(`${base}/events/${ev.id}/instances`)
      // No dates at all for a show the theatre says is still running is a bad answer, not an empty run.
      const why = 'why' in got ? got.why : !Array.isArray(got.data) ? 'not a list' : !got.data.length ? `no dates, though it runs until ${ev.lastInstanceDateTime!.slice(0, 10)}` : null
      if (why) { report.readFailures.push({ show: cleanShowName(ev.name), why }); failedShows.add(ev.id); continue }
      instances = (got as { data: SpektrixInstance[] }).data
    }
    readShows.add(ev.id)
    for (const i of instances) { const r = find(i.id); if (r) seen.add(r.id) }

    // The theatre itself says this performance is off.
    for (const i of instances.filter(x => x.cancelled)) {
      const row = find(i.id)
      if (!row || row.merged_into) continue
      const c = statusChange(row, 'cancelled', by, 'spektrix', stamp)
      if (!c.write) { report.unchanged++; continue }
      if (cancels >= MAX_CANCEL_PER_RUN) { report.notAttempted++; continue }
      cancels++
      const { error } = dry ? { error: null } : await db.from('events').update({ ...c.write, last_synced_at: stamp }).eq('id', row.id)
      if (error) report.writeFailures.push({ show: line(row), why: error.message }); else { report.cancelled++; report.written++ }
    }

    const plan = planShow(cfg, ev, instances, pageUrls, now)
    if (plan.reason) { report.notListed.push({ show: plan.name, reason: plan.reason }); continue }
    report.showsPermitted++
    report.performancesOnSource += plan.performances.length
    for (const p of plan.performances) {
      const row = find(p.instanceId), ids: Kept = { client: cfg.client, instance: p.instanceId, event: ev.id }
      if (row) {
        if (row.merged_into) { report.alreadyListed++; continue }   // folded into a seller's page
        const status = statusChange(row, 'upcoming', by, 'spektrix', stamp)
        if (status.held) report.onAtSourceButHeldOff.push(`${line(row)} (${status.why})`)
        const details = { ...(status.write?.details ?? row.details ?? {}), spektrix: ids }
        const next = { title: p.title, description: p.description, category: p.category, start_date: p.startUtc, image_url: p.imageUrl, own_ticket_url: p.pageUrl, source_url: p.sourceUrl }
        const same = (Object.keys(next) as Array<keyof typeof next>).every(k => k === 'start_date' ? Date.parse(row[k]) === Date.parse(next[k]) : (row[k] ?? null) === (next[k] ?? null))
          && !status.write && JSON.stringify(spektrixOf(row)) === JSON.stringify(ids)
        if (same) report.unchanged++
        if (dry) { if (!same) report.written++; continue }
        // Its slug, id and status stay (a stated change of status apart), so its page address never moves.
        const { error } = await db.from('events').update({ ...(same ? {} : { ...next, details, ...(status.write ? { status: status.write.status } : {}) }), last_synced_at: stamp }).eq('id', row.id)
        if (error) report.writeFailures.push({ show: line(row), why: error.message }); else if (!same) report.written++
        continue
      }
      const day = p.startUtc.slice(0, 10)
      const { data: others, error: othersError } = await db.from('events').select('start_date, source, source_url')
        .eq('venue_id', venue.id).is('merged_into', null).in('status', ['upcoming', 'on_sale', 'sold_out'])
        .gte('start_date', `${day}T00:00:00Z`).lt('start_date', `${day}T23:59:59Z`)
      if (othersError) { report.writeFailures.push({ show: `${p.title} ${p.startUtc.slice(0, 16)}`, why: `could not check for a copy: ${othersError.message}` }); continue }
      if (alreadyListed(p.startUtc, (others ?? []) as Array<{ start_date: string; source: string | null }>, cfg.source)) { report.alreadyListed++; continue }
      if (dry) { report.written++; continue }
      const slug = `${p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)}-${cfg.client}-${p.startUtc.slice(0, 16).replace(/[^0-9]/g, '')}`
      const add = (s: string) => db.from('events').insert({
        title: p.title, slug: s, description: p.description, category: p.category, venue_id: venue.id, start_date: p.startUtc,
        image_url: p.imageUrl, currency: 'GBP', own_ticket_url: p.pageUrl, status: 'upcoming', is_featured: false,
        source: cfg.source, source_url: p.sourceUrl, details: { spektrix: ids }, last_synced_at: stamp,
      })
      let { error } = await add(slug)
      if (error?.code === '23505' && /slug/.test(error.message)) ({ error } = await add(`${slug}-${p.instanceId.match(/^\d+/)?.[0]}`))   // another performance has the address
      if (error) report.writeFailures.push({ show: `${p.title} ${p.startUtc.slice(0, 16)}`, why: error.message })
      else report.written++
    }
  }

  // What we hold and this theatre no longer has. Reported only: a page of ours is never cancelled by silence. When a
  // show failed to read, rows that could be its own say nothing.
  for (const r of held) {
    if (seen.has(r.id) || r.merged_into || !['upcoming', 'on_sale', 'sold_out'].includes(r.status) || Date.parse(r.start_date) <= now) continue
    const show = spektrixOf(r).event
    if (failedShows.size && !(show && (readShows.has(show) || !failedShows.has(show)))) continue
    report.notOnSource.push(line(r))
  }
  report.outcome = report.readFailures.length || report.writeFailures.length || report.notAttempted ? 'partial' : 'ok'
  report.ok = report.outcome === 'ok'
  return report
}

export async function importSpektrixVenues(opts: { dry?: boolean; client?: string } = {}): Promise<{ venues: SpektrixVenueReport[] }> {
  const db = createAdminClient() as unknown as Loose
  const venues: SpektrixVenueReport[] = []
  for (const cfg of SPEKTRIX_VENUES.filter(c => !opts.client || c.client === opts.client)) venues.push(await importVenue(db, cfg, !!opts.dry, Date.now()))
  return { venues }
}
