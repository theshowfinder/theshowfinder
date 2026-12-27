// Runs the Spektrix venue import (rules in spektrixVenues.ts): reads each configured theatre's public Spektrix API,
// writes one row per permitted future performance, and reports every show it did not list and why.
import { createAdminClient } from '@/lib/supabase/admin'
import { parseSitemap } from './localEventParsing'
import { SPEKTRIX_VENUES, alreadyListed, planShow, type SpektrixEvent, type SpektrixInstance, type SpektrixVenueConfig } from './spektrixVenues'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = { from: (t: string) => any }
const UA = 'Mozilla/5.0 (compatible; TheShowFinderBot/1.0; +https://theshowfinder.com)'
const MAX_CANCEL_PER_RUN = 20

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000), cache: 'no-store' })
    return res.ok ? await res.json() as T : null
  } catch { return null }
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
  ok: boolean
  showsOnSource: number         // shows with a future performance in the theatre's own system
  showsPermitted: number
  performancesOnSource: number  // future performances of permitted shows
  written: number
  alreadyListed: number         // performances a ticket seller already lists (not added twice)
  cancelled: number
  notListed: Array<{ show: string; reason: string }>
  permissionNote?: string
  error?: string
}

async function importVenue(db: Loose, cfg: SpektrixVenueConfig, dry: boolean, now: number): Promise<SpektrixVenueReport> {
  const report: SpektrixVenueReport = { client: cfg.client, venue: cfg.venueSlug, ok: false, showsOnSource: 0, showsPermitted: 0, performancesOnSource: 0, written: 0, alreadyListed: 0, cancelled: 0, notListed: [] }
  const { data: venue } = await db.from('venues').select('id').eq('slug', cfg.venueSlug).maybeSingle()
  if (!venue?.id) { report.error = `venue ${cfg.venueSlug} not found`; return report }
  const base = `https://system.spektrix.com/${cfg.client}/api/v3`
  const events = await getJson<SpektrixEvent[]>(`${base}/events`)
  const maps = await Promise.all(cfg.siteSitemaps.map(getText))
  if (!events || maps.some(m => !m)) { report.error = `could not read ${events ? 'the theatre sitemap' : 'the Spektrix events list'}; nothing changed`; return report }
  const pageUrls = maps.flatMap(m => parseSitemap(m as string).entries.map(e => e.url.replace(/^http:/, 'https:')))
  if (!cfg.requireThirdPartyFlag) report.permissionNote = 'this theatre\'s Spektrix has no third-party listing flag; its public main shows are listed as on its own site'
  const future = events.filter(e => e.lastInstanceDateTime && Date.parse(`${e.lastInstanceDateTime}Z`) > now - 86_400_000)
  report.showsOnSource = future.length

  const keep = new Set<string>()
  for (const ev of future) {
    if (cfg.include && !cfg.include(ev)) { report.showsOnSource--; continue }   // films, exhibitions, talks: not counted
    const instances = (ev.attribute_ThirdPartyListings === true || !cfg.requireThirdPartyFlag) ? await getJson<SpektrixInstance[]>(`${base}/events/${ev.id}/instances`) ?? [] : []
    const plan = planShow(cfg, ev, instances, pageUrls, now)
    if (plan.reason) { report.notListed.push({ show: plan.name, reason: plan.reason }); continue }
    report.showsPermitted++
    report.performancesOnSource += plan.performances.length
    for (const p of plan.performances) {
      keep.add(p.sourceUrl)
      const day = p.startUtc.slice(0, 10)
      const { data: same } = await db.from('events').select('start_date, source, source_url')
        .eq('venue_id', venue.id).is('merged_into', null).in('status', ['upcoming', 'on_sale', 'sold_out'])
        .gte('start_date', `${day}T00:00:00Z`).lt('start_date', `${day}T23:59:59Z`)
      const rows = (same ?? []) as Array<{ start_date: string; source: string | null; source_url: string | null }>
      if (!rows.some(r => r.source_url === p.sourceUrl) && alreadyListed(p.startUtc, rows, cfg.source)) { report.alreadyListed++; continue }
      if (dry) { report.written++; continue }
      const slug = `${p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)}-${cfg.client}-${p.startUtc.slice(0, 16).replace(/[^0-9]/g, '')}`
      const { error } = await db.from('events').upsert({
        title: p.title, slug, description: p.description, category: p.category, venue_id: venue.id, start_date: p.startUtc,
        image_url: p.imageUrl, currency: 'GBP', own_ticket_url: p.pageUrl, status: 'upcoming', is_featured: false,
        source: cfg.source, source_url: p.sourceUrl, last_synced_at: new Date().toISOString(),
      }, { onConflict: 'source_url', ignoreDuplicates: false })
      if (error) report.notListed.push({ show: `${p.title} ${p.startUtc.slice(0, 16)}`, reason: `write failed: ${error.message}` })
      else report.written++
    }
  }

  // Performances the theatre no longer lists (or no longer permits): cancelled, a few per run, never all at once.
  if (keep.size > 0 && !dry) {
    const { data: mine } = await db.from('events').select('id, source_url').eq('source', cfg.source).gt('start_date', new Date(now).toISOString())
      .in('status', ['upcoming', 'on_sale', 'sold_out']).is('merged_into', null).limit(1000)
    const gone = ((mine ?? []) as Array<{ id: string; source_url: string }>).filter(r => !keep.has(r.source_url))
    if (gone.length <= Math.max(5, keep.size * 0.5)) {
      for (const r of gone.slice(0, MAX_CANCEL_PER_RUN)) { await db.from('events').update({ status: 'cancelled', last_synced_at: new Date().toISOString() }).eq('id', r.id); report.cancelled++ }
    } else {
      report.notListed.push({ show: '(removals)', reason: `${gone.length} of our rows are no longer listed - too many at once, nothing removed` })
    }
  }
  report.ok = true
  return report
}

export async function importSpektrixVenues(opts: { dry?: boolean; client?: string } = {}): Promise<{ venues: SpektrixVenueReport[] }> {
  const db = createAdminClient() as unknown as Loose
  const venues: SpektrixVenueReport[] = []
  for (const cfg of SPEKTRIX_VENUES.filter(c => !opts.client || c.client === opts.client)) venues.push(await importVenue(db, cfg, !!opts.dry, Date.now()))
  return { venues }
}
