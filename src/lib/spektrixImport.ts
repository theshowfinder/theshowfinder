// Runs the Spektrix venue import (rules in spektrixVenues.ts): reads each configured theatre's public Spektrix API,
// writes one row per permitted future performance, and reports every show it did not list and why.
//
// Stage 3B (31 Dec 2026). A performance is known by the theatre's own id for it, so a new page address, title or time
// updates the row we hold. Only the theatre saying "cancelled" cancels. A performance missing from a full read is
// reported and keeps its last confirmed status; a show whose dates could not be read is left alone. Each theatre is
// read, compared and reported on its own. Anything not read or not written makes the run "partial", never "ok".
//
// Permission: when the theatre's system says in so many words that a show may no longer be listed by others
// (ThirdPartyListings is false, not missing), the rows of exactly those performances are hidden, with the reason, and
// come back when it says yes again. A page that others also sell from, or that stands for other listings, stays: only
// the theatre's own link comes off it. Nothing is cancelled or deleted.
import { createAdminClient } from '@/lib/supabase/admin'
import { parseSitemap } from './localEventParsing'
import { SPEKTRIX_VENUES, cleanShowName, planShow, storedInstance, type SpektrixEvent, type SpektrixInstance, type SpektrixVenueConfig } from './spektrixVenues'
import { copyOf, findCopy, whenUk, type HeldCopy } from './copyCheck'
import { statusChange, type Speaker } from './statusHold'
import { readOnlyDb } from './readOnlyDb'
import { startOfUkDayIso } from './localEventParsing'
import { ukDate } from './ukTime'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = { from: (t: string) => any }
const UA = 'Mozilla/5.0 (compatible; TheShowFinderBot/1.0; +https://theshowfinder.com)'
const MAX_CANCEL_PER_RUN = 20
const MAX_HIDE_PER_RUN = 20
const HIDDEN_BY = 'theatre-permission'   // listing_hides.hidden_by: only hides made here are ever undone here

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
  /** We hold it; the theatre still has it, but as a kind we do not list (schools performance, class, lounge, talk). Unchanged. */
  heldButNotOurKind: string[]
  /** Could be a performance we already have: not added. For a person. */
  needsReview: string[]
  /** The theatre lists it; a seller's page for the same performance is held as cancelled, postponed or not listed. Not added. */
  sellerConflicts: string[]
  permission: {
    hidden: string[]        // permission withdrawn: our page of it hidden
    linkRemoved: string[]   // permission withdrawn, but the page is shared: only the theatre's link came off
    restored: string[]      // permission is back
    notStated: string[]     // shows we hold whose permission flag is missing: left as they are
  }
  /** Report-only runs: everything a live run would write, one line each. */
  plan?: Array<{ action: 'add' | 'update' | 'cancel' | 'confirm' | 'back on' | 'hide' | 'remove link' | 'restore'; show: string; id?: string; detail: string }>
  notListed: Array<{ show: string; reason: string }>
  permissionNote?: string
  error?: string
}

const SELLER_LINKS = ['tickets_url', 'see_tickets_affiliate_url', 'gigsberg_affiliate_url', 'stubhub_url', 'ttd_url'] as const
type Row = { id: string; title: string; slug: string; description: string | null; category: string; image_url: string | null; own_ticket_url: string | null; start_date: string; status: string; source_url: string | null; merged_into: string | null; details: Record<string, unknown> | null } & Record<(typeof SELLER_LINKS)[number], string | null>
type Withdrawn = { at: string; how: 'hidden' | 'link'; reason: string; link: string | null }
type Kept = { client?: string; instance?: string; event?: string; withdrawn?: Withdrawn }   // details.spektrix: the ids, in full
const spektrixOf = (r: Row) => (r.details?.spektrix ?? {}) as Kept

/** Every future row of this theatre, whatever its status. Throws when it cannot be read: then nothing is touched. */
async function heldRows(db: Loose, source: string, now: number): Promise<Row[]> {
  const out: Row[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('events').select('id, title, slug, description, category, image_url, own_ticket_url, start_date, status, source_url, merged_into, details, tickets_url, see_tickets_affiliate_url, gigsberg_affiliate_url, stubhub_url, ttd_url')
      .eq('source', source).gt('start_date', new Date(now - 86_400_000).toISOString()).order('id').range(from, from + 999)
    if (error) throw new Error(`could not read the rows we hold: ${error.message}`)
    out.push(...((data ?? []) as Row[]))
    if ((data ?? []).length < 1000) return out
  }
}

/** Whether a page is more than this theatre's own listing: another seller's link is on it, or other listings lead to it. */
async function sharedPage(db: Loose, row: Row): Promise<boolean> {
  if (SELLER_LINKS.some(k => row[k])) return true
  const folded = await db.from('events').select('id').eq('merged_into', row.id).limit(1)
  const grouped = await db.from('event_canonical_map').select('id').eq('canonical_id', row.id).neq('id', row.id).limit(1)
  if (folded.error || grouped.error) throw new Error(`could not check who else uses the page: ${(folded.error ?? grouped.error).message}`)
  return (folded.data ?? []).length > 0 || (grouped.data ?? []).length > 0
}

async function importVenue(db: Loose, cfg: SpektrixVenueConfig, dry: boolean, now: number): Promise<SpektrixVenueReport> {
  const report: SpektrixVenueReport = { client: cfg.client, venue: cfg.venueSlug, outcome: 'failed', ok: false, showsOnSource: 0, showsPermitted: 0, performancesOnSource: 0, written: 0, unchanged: 0, alreadyListed: 0, cancelled: 0, readFailures: [], writeFailures: [], notAttempted: 0, notOnSource: [], onAtSourceButHeldOff: [], heldButNotOurKind: [], needsReview: [], sellerConflicts: [], permission: { hidden: [], linkRemoved: [], restored: [], notStated: [] }, notListed: [], ...(dry ? { plan: [] } : {}) }
  const { data: venue, error: venueError } = await db.from('venues').select('id, name, city, postcode, lat, lng').eq('slug', cfg.venueSlug).maybeSingle()
  if (venueError || !venue?.id) { report.error = venueError ? `could not read venue ${cfg.venueSlug}: ${venueError.message}` : `venue ${cfg.venueSlug} not found`; return report }
  const base = `https://system.spektrix.com/${cfg.client}/api/v3`
  const list = await getJson<SpektrixEvent[]>(`${base}/events`)
  const maps = await Promise.all(cfg.siteSitemaps.map(getText))
  const events = 'data' in list && Array.isArray(list.data) && list.data.length ? list.data : null
  if (!events || maps.some(m => !m)) { report.error = `could not read ${events ? 'the theatre sitemap' : `the Spektrix events list (${'why' in list ? list.why : 'empty'})`}; nothing changed`; return report }
  let held: Row[]
  const hiddenHere = new Set<string>()
  try {
    held = await heldRows(db, cfg.source, now)
    const { data, error } = await db.from('listing_hides').select('event_id').eq('hidden_by', HIDDEN_BY)
    if (error) throw new Error(`could not read hidden listings: ${error.message}`)
    for (const h of (data ?? []) as Array<{ event_id: string }>) hiddenHere.add(h.event_id)
  } catch (e) { report.error = `${e instanceof Error ? e.message : e}; nothing changed`; return report }

  const who: Speaker = { source: 'spektrix', by: `spektrix/${cfg.source}`, via: 'direct' }, stamp = new Date(now).toISOString()
  const twice = new Set<string>(), byFull = new Map<string, Row>(), byNumber = new Map<string, Row>()
  for (const r of held) {
    const at = storedInstance(r.source_url), full = spektrixOf(r).instance ?? at.full
    // One performance id on two rows: which is the performance is not ours to pick. Neither is touched.
    const map = full ? byFull : byNumber, key = full ?? at.number
    if (!key) continue
    if (map.has(key)) { twice.add(r.id); twice.add(map.get(key)!.id); report.needsReview.push(`${r.title} ${whenUk(r.start_date)}: one performance id on two of our rows (${map.get(key)!.id}, ${r.id})`) }
    else map.set(key, r)   // byNumber: HOME rows stored before the full id was kept
  }
  const find = (instance: string) => byFull.get(instance) ?? byNumber.get(instance.match(/^\d+/)?.[0] ?? '')
  const line = (r: Row) => `${r.title} ${whenUk(r.start_date)}`
  type Action = NonNullable<SpektrixVenueReport['plan']>[number]
  const would = (action: Action['action'], show: string, detail: string, id?: string) => { report.plan?.push({ action, show, detail, ...(id ? { id } : {}) }) }
  const live = (r: Row) => ['upcoming', 'on_sale', 'sold_out'].includes(r.status)

  const pageUrls = maps.flatMap(m => parseSitemap(m as string).entries.map(e => e.url.replace(/^http:/, 'https:')))
  if (!cfg.requireThirdPartyFlag) report.permissionNote = 'this theatre\'s Spektrix has no third-party listing flag; its public main shows are listed as on its own site'
  const future = events.filter(e => e.lastInstanceDateTime && Date.parse(`${e.lastInstanceDateTime}Z`) > now - 86_400_000)
  report.showsOnSource = future.length

  const seen = new Set<string>()          // rows whose performance the theatre's system still has, listed by us or not
  const handled = new Set<string>()       // of those, the ones this run looked at as a listing of ours
  const failedShows = new Set<string>(), readShows = new Set<string>()
  let cancels = 0, hides = 0
  for (const ev of future) {
    if (cfg.include && !cfg.include(ev)) { report.showsOnSource--; continue }   // films, exhibitions, talks: not counted
    let instances: SpektrixInstance[] = []
    const allowed = ev.attribute_ThirdPartyListings === true || !cfg.requireThirdPartyFlag
    const mayBeHeld = held.some(r => spektrixOf(r).event ? spektrixOf(r).event === ev.id : cleanShowName(r.title) === cleanShowName(ev.name))
    // A show we may not list is read only when we hold it: to know exactly which of our rows are its performances.
    if (allowed || mayBeHeld) {
      const got = await getJson<SpektrixInstance[]>(`${base}/events/${ev.id}/instances`)
      // No dates at all for a show the theatre says is still running is a bad answer, not an empty run.
      const why = 'why' in got ? got.why : !Array.isArray(got.data) ? 'not a list' : !got.data.length ? `no dates, though it runs until ${ev.lastInstanceDateTime!.slice(0, 10)}` : null
      if (why) { report.readFailures.push({ show: cleanShowName(ev.name), why }); failedShows.add(ev.id); continue }
      instances = (got as { data: SpektrixInstance[] }).data
    }
    readShows.add(ev.id)
    for (const i of instances) { const r = find(i.id); if (r) seen.add(r.id) }

    if (!allowed) {
      const mine = instances.map(i => byFull.get(i.id)).filter((r): r is Row => !!r && !r.merged_into && !twice.has(r.id) && live(r) && Date.parse(r.start_date) > now)
      for (const i of instances) { const x = byFull.get(i.id); if (x) handled.add(x.id) }
      if (mine.length && ev.attribute_ThirdPartyListings !== false) report.permission.notStated.push(`${cleanShowName(ev.name)} (${mine.length} listed)`)
      else for (const row of mine) {
        if (spektrixOf(row).withdrawn) { report.unchanged++; continue }
        if (hides >= MAX_HIDE_PER_RUN) { report.notAttempted++; continue }
        hides++
        const reason = `Permission withdrawn: ${cfg.source} marks this show as not for third-party listing (Spektrix event ${ev.id}, performance ${spektrixOf(row).instance ?? storedInstance(row.source_url).full})`
        try {
          const shared = await sharedPage(db, row)
          const withdrawn: Withdrawn = { at: stamp, how: shared ? 'link' : 'hidden', reason, link: row.own_ticket_url }
          if (!dry) {
            // Hidden first, then recorded: cut short in between, the next run finds no record and does both again.
            if (!shared && !hiddenHere.has(row.id)) {
              const { error } = await db.from('listing_hides').insert({ event_id: row.id, reason, hidden_by: HIDDEN_BY })
              if (error && error.code !== '23505') throw new Error(error.message)   // 23505: someone hid it already. Theirs stays
            }
            const ids: Kept = { client: cfg.client, instance: spektrixOf(row).instance ?? storedInstance(row.source_url).full ?? undefined, event: ev.id, withdrawn }
            const { error } = await db.from('events').update({ ...(shared ? { own_ticket_url: null } : {}), details: { ...(row.details ?? {}), spektrix: ids }, last_synced_at: stamp }).eq('id', row.id)
            if (error) throw new Error(error.message)
          }
          would(shared ? 'remove link' : 'hide', line(row), reason, row.id)
          report.permission[shared ? 'linkRemoved' : 'hidden'].push(line(row)); report.written++
        } catch (e) { report.writeFailures.push({ show: line(row), why: e instanceof Error ? e.message : String(e) }) }
      }
      report.notListed.push({ show: cleanShowName(ev.name), reason: ev.attribute_ThirdPartyListings === false ? 'the theatre says no third-party listing' : 'no third-party listing permission' })
      continue
    }

    // The theatre itself says this performance is off.
    for (const i of instances.filter(x => x.cancelled)) {
      const row = find(i.id)
      if (row) handled.add(row.id)
      if (!row || row.merged_into || twice.has(row.id)) continue
      const c = statusChange(row, 'cancelled', who, stamp)
      if (c.held) { report.sellerConflicts.push(`${line(row)} (${c.why})`); continue }
      if (!c.write) { report.unchanged++; continue }
      if (!c.confirms && cancels >= MAX_CANCEL_PER_RUN) { report.notAttempted++; continue }
      if (!c.confirms) cancels++
      const { error } = dry ? { error: null } : await db.from('events').update({ ...c.write, last_synced_at: stamp }).eq('id', row.id)
      if (error) report.writeFailures.push({ show: line(row), why: error.message }); else { would(c.confirms ? 'confirm' : 'cancel', line(row), 'the theatre says cancelled', row.id); if (!c.confirms) report.cancelled++; report.written++ }
    }

    const plan = planShow(cfg, ev, instances, pageUrls, now)
    if (plan.reason) { report.notListed.push({ show: plan.name, reason: plan.reason }); continue }
    report.showsPermitted++
    report.performancesOnSource += plan.performances.length
    for (const p of plan.performances) {
      const row = find(p.instanceId), ids: Kept = { client: cfg.client, instance: p.instanceId, event: ev.id }
      if (row) {
        handled.add(row.id)
        if (twice.has(row.id)) continue
        if (row.merged_into) { report.alreadyListed++; continue }   // folded into a seller's page
        const back = !!spektrixOf(row).withdrawn || hiddenHere.has(row.id)
        if (back && !dry && hiddenHere.has(row.id)) {
          const { error } = await db.from('listing_hides').delete().eq('event_id', row.id).eq('hidden_by', HIDDEN_BY)
          if (error) { report.writeFailures.push({ show: line(row), why: `could not show it again: ${error.message}` }); continue }
        }
        const status = statusChange(row, 'upcoming', who, stamp)
        if (status.held) report.onAtSourceButHeldOff.push(`${line(row)} (${status.why})`)
        const details = { ...(status.write?.details ?? row.details ?? {}), spektrix: ids }
        const next = { title: p.title, description: p.description, category: p.category, start_date: p.startUtc, image_url: p.imageUrl, own_ticket_url: p.pageUrl, source_url: p.sourceUrl }
        const changed = (Object.keys(next) as Array<keyof typeof next>).filter(k => k === 'start_date' ? Date.parse(row[k]) !== Date.parse(next[k]) : (row[k] ?? null) !== (next[k] ?? null)) as string[]
        const kept = spektrixOf(row)
        if (kept.client !== ids.client || kept.instance !== ids.instance || kept.event !== ids.event || kept.withdrawn) changed.push('ids')
        const same = !changed.length && !status.write
        if (!same) would(back ? 'restore' : status.write ? 'back on' : 'update', line(row), changed.join(', ') + (changed.includes('start_date') ? ` (${whenUk(row.start_date)} to ${whenUk(p.startUtc)})` : ''), row.id)
        if (same) report.unchanged++
        if (dry) { if (!same) report.written++; if (back) report.permission.restored.push(line(row)); continue }
        // Its slug, id and status stay (a stated change of status apart), so its page address never moves.
        const { error } = await db.from('events').update({ ...(same ? {} : { ...next, details, ...(status.write ? { status: status.write.status } : {}) }), last_synced_at: stamp }).eq('id', row.id)
        if (error) report.writeFailures.push({ show: line(row), why: error.message }); else { if (!same) report.written++; if (back) report.permission.restored.push(line(row)) }
        continue
      }
      const dayStart = startOfUkDayIso(Date.parse(p.startUtc)), label = `${p.title} ${whenUk(p.startUtc)}`
      const { data: others, error: othersError } = await db.from('events').select('id, title, start_date, doors_time, category, status, source, source_url, ticketmaster_id, slug')
        .eq('venue_id', venue.id).is('merged_into', null).gte('start_date', dayStart).lt('start_date', new Date(Date.parse(dayStart) + 26 * 3_600_000).toISOString())
      if (othersError) { report.writeFailures.push({ show: label, why: `could not check for a copy: ${othersError.message}` }); continue }
      // The same performance, by the shared rules. Another show in the room at that hour is no reason to leave this one out.
      const mineAs = (x: typeof p) => ({ title: x.title, start: x.startUtc, timeIs: 'start' as const, venue, ref: { provider: 'spektrix' as const, source: cfg.source, id: x.instanceId } })
      const copies: HeldCopy[] = ((others ?? []) as Array<Omit<Parameters<typeof copyOf>[0], 'venue'>>).filter(e => e.source !== cfg.source && ukDate(e.start_date) === ukDate(p.startUtc)).map(e => copyOf({ ...e, venue }))
      const copy = findCopy(mineAs(p), copies, plan.performances.filter(x => x !== p && ukDate(x.startUtc) === ukDate(p.startUtc)).map(mineAs))
      if (copy.kind === 'listed') { report.alreadyListed++; continue }
      if (copy.kind === 'off') { report.sellerConflicts.push(`${label}: ${copy.why} (${copy.copy.label})`); continue }
      if (copy.kind === 'review') { report.needsReview.push(`${label}: ${copy.why} (${copy.copies.map(c => c.label).join(' / ')})`); continue }
      if (dry) { would('add', label, p.sourceUrl); report.written++; continue }
      const slug = `${p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)}-${cfg.client}-${p.startUtc.slice(0, 16).replace(/[^0-9]/g, '')}`
      const add = (s: string) => db.from('events').insert({
        title: p.title, slug: s, description: p.description, category: p.category, venue_id: venue.id, start_date: p.startUtc,
        image_url: p.imageUrl, currency: 'GBP', own_ticket_url: p.pageUrl, status: 'upcoming', is_featured: false,
        source: cfg.source, source_url: p.sourceUrl, details: { spektrix: ids }, last_synced_at: stamp,
      })
      let { error } = await add(slug)
      if (error?.code === '23505' && /slug/.test(error.message)) ({ error } = await add(`${slug}-${p.instanceId.match(/^\d+/)?.[0]}`))   // another performance has the address
      if (error) report.writeFailures.push({ show: `${p.title} ${whenUk(p.startUtc)}`, why: error.message })
      else report.written++
    }
  }

  // What we hold and this theatre no longer has. Reported only: a page of ours is never cancelled by silence. When a
  // show failed to read, rows that could be its own say nothing.
  for (const r of held) {
    if (seen.has(r.id) && !handled.has(r.id) && !r.merged_into && !twice.has(r.id) && Date.parse(r.start_date) > now) report.heldButNotOurKind.push(`${line(r)} (${r.status})`)
    if (seen.has(r.id) || r.merged_into || twice.has(r.id) || !live(r) || Date.parse(r.start_date) <= now) continue
    const show = spektrixOf(r).event
    if (failedShows.size && !(show && (readShows.has(show) || !failedShows.has(show)))) continue
    report.notOnSource.push(line(r))
  }
  report.outcome = report.readFailures.length || report.writeFailures.length || report.notAttempted ? 'partial' : 'ok'
  report.ok = report.outcome === 'ok'
  return report
}

export async function importSpektrixVenues(opts: { dry?: boolean; client?: string } = {}): Promise<{ venues: SpektrixVenueReport[] }> {
  const db = (opts.dry ? readOnlyDb(createAdminClient()) : createAdminClient()) as unknown as Loose
  const venues: SpektrixVenueReport[] = []
  for (const cfg of SPEKTRIX_VENUES.filter(c => !opts.client || c.client === opts.client)) venues.push(await importVenue(db, cfg, !!opts.dry, Date.now()))
  return { venues }
}
