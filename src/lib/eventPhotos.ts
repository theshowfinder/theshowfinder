// Real photos for shows that only have Ticketmaster's generic category picture ('/dam/c/'), ~1,280 upcoming shows on
// 18 Dec 2026 (Chris: "get the real photos if that helps Google and AI searches"). Sources, best first, all our own
// data so nothing is copied from sites whose pictures we may not use:
//   1. the act's own photo on its artist record (when it is a real one);
//   2. Ticketmaster's photo of the act ('/dam/a/', attraction image) on another of the act's shows;
//   3. Gigsberg's performer photo for the show (affiliate catalogue);
//   4. Ticketmaster's picture of another show by the same act ('/dam/e/'), only when it is the act's headline show;
//   5. See Tickets' picture for the show (Awin feed; a 300px square).
// Never StubHub's pictures: its affiliate terms forbid using them (18 Dec 2026). Shows and artists that already carry one
// get a permitted picture instead, or none (the page then shows its category picture).
// The artist record also gets the act photo when it only had a stock one. The Ticketmaster import keeps a real photo
// instead of putting the stock one back (src/lib/ticketmaster.ts).
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllPages } from '@/lib/pagedFetch'
import { isStockTmImage, isStubHubImage, pickActPhoto, seeTicketsFeedImage } from '@/lib/eventImages'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = any

export interface FillPhotosResult { dryRun: boolean; stockShows: number; filled: number; artistsUpdated: number; stubhubRemoved: number; bySource: Record<string, number>; left: number; examples: string[] }

export async function fillEventPhotos(opts: { dryRun?: boolean } = {}): Promise<FillPhotosResult> {
  const db: Db = createAdminClient()
  const nowIso = new Date().toISOString()
  const stock = await fetchAllPages<any>((from, to) => db.from('events')
    .select('id, title, image_url, event_artists(artist_id, is_headliner)')
    .gte('start_date', nowIso).is('merged_into', null)
    // Also shows with only our category placeholder or no picture at all (full audit, 23 Dec 2026: 7,583 shows, 1,441 of
    // them by an act whose photo we already hold; See Tickets' feed sends 70-pixel thumbnails).
    .or('image_url.like.%ticketm.net/dam/c/%,image_url.like.%stubcloudstatic.com%,image_url.like.%ebayimg.com%,image_url.like.%/event-fallbacks/%,image_url.is.null')
    .order('id').range(from, to))
  const res: FillPhotosResult = { dryRun: !!opts.dryRun, stockShows: stock.length, filled: 0, artistsUpdated: 0, stubhubRemoved: 0, bySource: {}, left: 0, examples: [] }
  if (!stock.length) return res

  // The act for each show: its headliner, else its only act.
  const actOf = new Map<string, string>()
  for (const e of stock) {
    const links = (e.event_artists ?? []) as Array<{ artist_id: string; is_headliner: boolean | null }>
    const head = links.find(l => l.is_headliner) ?? (links.length === 1 ? links[0] : null)
    if (head) actOf.set(e.id, head.artist_id)
  }
  const actIds = [...new Set(actOf.values())]
  const artists = new Map<string, { image_url: string | null; name: string }>()
  const siblings = new Map<string, string[]>()
  for (let i = 0; i < actIds.length; i += 150) {
    const ids = actIds.slice(i, i + 150)
    const [{ data: arts }, { data: sib }] = await Promise.all([
      db.from('artists').select('id, name, image_url').in('id', ids),
      // The act's other shows with a real Ticketmaster picture, newest first; only shows the act headlines.
      db.from('event_artists').select('artist_id, is_headliner, events!inner(image_url, created_at)').in('artist_id', ids)
        .or('image_url.like.%ticketm.net/dam/a/%,image_url.like.%ticketm.net/dam/e/%', { referencedTable: 'events' }).limit(5000),
    ])
    for (const a of (arts ?? []) as any[]) artists.set(a.id, { image_url: a.image_url, name: a.name })
    for (const s of ((sib ?? []) as any[]).filter(x => x.is_headliner !== false).sort((x, y) => String(y.events.created_at).localeCompare(String(x.events.created_at)))) {
      siblings.set(s.artist_id, [...(siblings.get(s.artist_id) ?? []), s.events.image_url])
    }
  }

  // Pictures our affiliate partners give for each show (Gigsberg, StubHub, See Tickets catalogues).
  const feed = new Map<string, { gb?: string; st?: string }>()
  const ids = stock.map((e: any) => e.id)
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200)
    const [{ data: gb }, { data: st }] = await Promise.all([
      db.from('gigsberg_catalogue_events').select('matched_event_id, image_url').in('matched_event_id', part).not('image_url', 'is', null),
      db.from('see_tickets_catalogue_events').select('matched_event_id, raw').in('matched_event_id', part),
    ])
    const put = (id: string, k: 'gb' | 'st', url: string | null | undefined) => { if (url && /^https?:\/\//.test(url)) feed.set(id, { ...(feed.get(id) ?? {}), [k]: feed.get(id)?.[k] ?? url.replace(/^http:\/\//, 'https://') }) }
    for (const r of (gb ?? []) as any[]) put(r.matched_event_id, 'gb', r.image_url)
    for (const r of (st ?? []) as any[]) put(r.matched_event_id, 'st', seeTicketsFeedImage(r.raw?.aw_image_url))
  }

  const byUrl = new Map<string, string[]>()
  const stubhubOnly: string[] = []
  const artistFix = new Map<string, string>()
  for (const e of stock) {
    const act = actOf.get(e.id)
    const a = act ? artists.get(act) : null
    const actPick = act ? pickActPhoto(a?.image_url, siblings.get(act) ?? []) : null
    const f = feed.get(e.id)
    const pick: { url: string; source: string } | null =
      actPick && actPick.source !== 'show' ? actPick
      : f?.gb ? { url: f.gb, source: 'gigsberg' }
      : actPick ?? (f?.st ? { url: f.st, source: 'see_tickets' } : null)
    if (!pick) {
      // A StubHub picture with nothing permitted to replace it is removed (the page shows its category picture).
      if (isStubHubImage(e.image_url)) stubhubOnly.push(e.id)
      else res.left++
      continue
    }
    res.filled++
    res.bySource[pick.source] = (res.bySource[pick.source] ?? 0) + 1
    byUrl.set(pick.url, [...(byUrl.get(pick.url) ?? []), e.id])
    if (act && pick.source === 'act' && (!a?.image_url || isStockTmImage(a.image_url) || isStubHubImage(a.image_url))) artistFix.set(act, pick.url)
    if (res.examples.length < 25) res.examples.push(`${e.title} <- ${pick.source}${a ? ` (${a.name})` : ''}`)
  }
  res.artistsUpdated = artistFix.size
  res.stubhubRemoved = stubhubOnly.length
  if (opts.dryRun) return res

  for (let i = 0; i < stubhubOnly.length; i += 200) await db.from('events').update({ image_url: null }).in('id', stubhubOnly.slice(i, i + 200))
  // Artist records still carrying a StubHub picture lose it (their pages fall back to the act's shows' pictures).
  await db.from('artists').update({ image_url: null }).or('image_url.like.%stubcloudstatic.com%,image_url.like.%ebayimg.com%')
  await db.from('events').update({ image_url: null }).lt('start_date', nowIso).or('image_url.like.%stubcloudstatic.com%,image_url.like.%ebayimg.com%')

  for (const [url, ids] of byUrl) {
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await db.from('events').update({ image_url: url }).in('id', ids.slice(i, i + 200))
      if (error) throw new Error(`update shows: ${error.message}`)
    }
  }
  for (const [id, url] of artistFix) await db.from('artists').update({ image_url: url }).eq('id', id)
  return res
}
