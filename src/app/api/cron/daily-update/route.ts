import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createAdminClient } from '@/lib/supabase/admin'
import { createPublicClient } from '@/lib/supabase/public'
import { resend, FROM_EMAIL, listUnsubscribeHeaders } from '@/lib/resend'
import { buildUnsubscribeLink } from '@/lib/newsletterContent'
import { withJobRun } from '@/lib/jobRuns'
import { loadFollowData } from '@/lib/followAlertData'
import { buildFollowAlerts } from '@/lib/follows'
import { reissuedEventIds } from '@/lib/onsaleReissued'
import { fetchEventsThisWeek, fetchOnSaleThisWeek, LIVE_EVENT_STATUSES } from '@/lib/eventPools'
import { distanceKm } from '@/lib/nearestStations'
import { fetchAllArtists } from '@/lib/allArtists'
import { eventImageUrl } from '@/lib/eventImages'
import { isPackageOrClassTitle } from '@/lib/eventTitles'
import { fmtOnSaleLabel, groupDateCount } from '@/lib/on-sale'
import { matchStory, type AlertStoryFacts, type AlertSubscriber } from '@/lib/newsAlertTargeting'
import {
  buildDailyEmail, dailySummary, hasAnyContent, worthSending, isUkMonday, nearFirst, ukDayKey,
  MAX_ACTS, MAX_NEWS, MAX_PICKS, MAX_SALES, DATES_PER_ACT,
  type DailyActDates, type DailyContent, type DailyNews, type DailySale, type DailyShow,
} from '@/lib/dailyUpdate'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

// "Your daily update" (Chris, 11 Dec 2026), every morning at 07:10 UTC (vercel.json). One email per person per day at
// most, replacing the separate on-sale-now, follow, news, weekend and weekly emails (no longer scheduled). Mode is in
// email_settings.daily_mode (migration 145): 'preview' sends three sample emails to hello@ only, 'live' sends to
// everyone, 'off' sends nothing. ?dry=1 shows who would get what without sending. Every send is logged in email_log
// (Admin -> Subscribers). Weekly subscribers get it on Mondays only, with everything since their last one.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any
const PREVIEW_TO = process.env.DIGEST_PREVIEW_EMAIL || 'hello@theshowfinder.com'
const SALE_BACK_H = 12, SALE_AHEAD_H = 29          // sales from last night up to tomorrow lunchtime
const SEND_GAP_MS = 600                              // Resend allows 2 requests a second

const norm = (e: string) => e.trim().toLowerCase()
const mask = (e: string) => e.replace(/^(.{2}).*(@.*)$/, '$1***$2')
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
/** Send one email, retrying once on Resend's rate limit. Returns the Resend id or throws with Resend's error. */
async function sendOne(msg: Parameters<typeof resend.emails.send>[0]): Promise<string | null> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { data, error } = await resend.emails.send(msg)
    if (!error) return data?.id ?? null
    const e = error as { name?: string; statusCode?: number; message?: string }
    if (attempt < 3 && (e.statusCode === 429 || /rate/i.test(`${e.name} ${e.message}`))) { await sleep(1500 * attempt); continue }
    throw new Error(JSON.stringify(error))
  }
  return null
}

const ATTRACTION = /\b(standard entry|entry ticket|admission|exhibition|museum|tour of|guided)\b/i

interface Person { email: string; city: string | null; interest: string | null; weekly: boolean; subscriber: boolean }

async function run(opts: { dry: boolean; force: boolean; previewOnly?: boolean }) {
  const db = createAdminClient() as Loose
  const pub = createPublicClient()
  const now = new Date()
  const runISO = now.toISOString()
  const day = ukDayKey(now)
  const monday = isUkMonday(now)

  const { data: setting } = await db.from('email_settings').select('daily_mode').eq('id', 1).maybeSingle()
  const mode: 'off' | 'preview' | 'live' = opts.previewOnly ? 'preview' : (setting?.daily_mode ?? 'preview')
  if (mode === 'off' && !opts.dry) return { success: true, mode, skipped: 'daily email is switched off' }

  // ── Who ────────────────────────────────────────────────────────────────
  const { data: subRows, error: subErr } = await db.from('subscribers').select('email, city, interest, email_frequency').is('unsubscribed_at', null)
  if (subErr) throw new Error(`subscribers: ${subErr.message} (has migration 145 been run?)`)
  const people = new Map<string, Person>()
  for (const r of (subRows ?? []) as Loose[]) {
    const e = norm(r.email)
    people.set(e, { email: e, city: r.city ?? null, interest: r.interest ?? null, weekly: r.email_frequency === 'weekly', subscriber: true })
  }
  const { follows, shows } = await loadFollowData(db, runISO)
  // Following without joining the newsletter: they asked only for news about what they follow.
  for (const f of follows) { const e = norm(f.email); if (!people.has(e)) people.set(e, { email: e, city: null, interest: null, weekly: false, subscriber: false }) }

  // A city for people who never gave one: where the shows they asked reminders for are.
  const { data: remCityRows } = await db.from('event_reminders').select('email, events!inner(venue:venues(city))').limit(5000)
  const cityVotes = new Map<string, Map<string, number>>()
  for (const r of (remCityRows ?? []) as Loose[]) {
    const c = r.events?.venue?.city; if (!c) continue
    const m = cityVotes.get(norm(r.email)) ?? new Map<string, number>(); m.set(c, (m.get(c) ?? 0) + 1); cityVotes.set(norm(r.email), m)
  }
  for (const p of people.values()) {
    if (p.city) continue
    const votes = cityVotes.get(p.email); if (!votes) continue
    p.city = [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0]
  }
  // Never to an address on the block list (Admin -> Unsubscribes).
  const { data: blocked } = await db.from('email_blocklist').select('email')
  for (const b of (blocked ?? []) as Loose[]) people.delete(norm(b.email))
  const cityFor = (email: string) => people.get(norm(email))?.city ?? null

  // ── New dates from what they follow ────────────────────────────────────
  const newDates = new Map<string, { acts: DailyActDates[]; followIds: string[] }>()
  for (const b of buildFollowAlerts(follows, shows, runISO, { perFollow: DATES_PER_ACT, perEmail: DATES_PER_ACT * MAX_ACTS, cityFor })) {
    newDates.set(norm(b.email), {
      acts: b.items.slice(0, MAX_ACTS).map(it => ({
        kind: it.kind, name: it.name, slug: it.slug, more: it.more,
        shows: it.shows.map(s => ({ id: s.id, slug: s.slug, title: s.title, startISO: s.startISO, venueName: s.venueName, city: s.city, ticketsUrl: s.ticketsUrl ?? null })),
      })),
      followIds: [],
    })
  }
  const followIdsByEmail = new Map<string, string[]>()
  for (const f of follows) { const e = norm(f.email); followIdsByEmail.set(e, [...(followIdsByEmail.get(e) ?? []), f.id]) }

  // ── Tickets going on sale: their reminders, and shows by acts/venues they follow ──
  const from = new Date(now.getTime() - SALE_BACK_H * 3_600_000).toISOString(), to = new Date(now.getTime() + SALE_AHEAD_H * 3_600_000).toISOString()
  const cols = 'id, email, events!inner(id, slug, title, status, onsale_date, presale_start, presale_name, tickets_url, venue:venues(name, city))'
  const [onR, preR] = await Promise.all([
    db.from('event_reminders').select(cols).is('sent_at', null).is('onsale_sent_at', null).gte('events.onsale_date', from).lte('events.onsale_date', to).in('events.status', ['upcoming', 'on_sale']).limit(3000),
    db.from('event_reminders').select(cols).is('presale_sent_at', null).is('onsale_sent_at', null).gte('events.presale_start', from).lte('events.presale_start', to).in('events.status', ['upcoming', 'on_sale']).limit(3000),
  ])
  const remRows = [...((onR.data ?? []) as Loose[]).map(r => ({ r, kind: 'onsale' as const })), ...((preR.data ?? []) as Loose[]).map(r => ({ r, kind: 'presale' as const }))]
    .filter(x => x.kind === 'onsale' || !x.r.events.onsale_date || Date.parse(x.r.events.presale_start) < Date.parse(x.r.events.onsale_date))
  const { data: saleEvents } = await db.from('events')
    .select('id, slug, title, start_date, onsale_date, tickets_url, venue_id, venue:venues(name, city), event_artists(artist_id, is_headliner, artists(name, slug))')
    .gte('onsale_date', from).lte('onsale_date', to).in('status', ['upcoming', 'on_sale']).is('merged_into', null).limit(2000)
  const reissued = await reissuedEventIds(db, [...remRows.map(x => x.r.events.id), ...((saleEvents ?? []) as Loose[]).map(e => e.id)])
  const sales = new Map<string, { items: DailySale[]; reminderOn: string[]; reminderPre: string[]; followedEventIds: string[] }>()
  const salesFor = (e: string) => { const k = norm(e); if (!sales.has(k)) sales.set(k, { items: [], reminderOn: [], reminderPre: [], followedEventIds: [] }); return sales.get(k)! }
  for (const { r, kind } of remRows) {
    if (reissued.has(r.events.id)) continue
    const s = salesFor(r.email)
    if (s.items.some(i => i.eventId === r.events.id)) continue
    s.items.push({ eventId: r.events.id, slug: r.events.slug, title: r.events.title, kind, atISO: kind === 'presale' ? r.events.presale_start : r.events.onsale_date,
      presaleName: r.events.presale_name ?? null, venueName: r.events.venue?.name ?? null, city: r.events.venue?.city ?? null, ticketsUrl: r.events.tickets_url ?? null, more: 0 })
    if (kind === 'onsale') s.reminderOn.push(r.id); else s.reminderPre.push(r.id)
  }
  const liveSales = ((saleEvents ?? []) as Loose[]).filter(e => !reissued.has(e.id))
  const head = (e: Loose) => (e.event_artists ?? []).find((a: Loose) => a.is_headliner) ?? null
  if (liveSales.length) {
    const { data: sentRows } = await db.from('subscriber_sends').select('email, ref').eq('kind', 'onsale').in('ref', liveSales.map(e => e.id))
    const already = new Set(((sentRows ?? []) as Loose[]).map(r => `${norm(r.email)}|${r.ref}`))
    for (const f of follows) {
      const e = norm(f.email)
      const mine = liveSales.filter(ev => (f.kind === 'artist' ? head(ev)?.artist_id === f.targetId : ev.venue_id === f.targetId) && !already.has(`${e}|${ev.id}`))
      if (!mine.length) continue
      const s = salesFor(e)
      const fresh = mine.filter(ev => !s.items.some(i => i.eventId === ev.id))
      if (!fresh.length) continue
      const picked = nearFirst(fresh.map(ev => ({ ev, city: ev.venue?.city ?? null, startISO: ev.start_date })), cityFor(e), 1)
      const ev = picked.shows[0].ev, h = head(ev)
      s.items.push({ eventId: ev.id, slug: ev.slug, title: ev.title, kind: 'onsale', atISO: ev.onsale_date, venueName: ev.venue?.name ?? null, city: ev.venue?.city ?? null,
        ticketsUrl: ev.tickets_url ?? null, more: picked.more, artistName: h?.artists?.name ?? f.targetName, artistSlug: h?.artists?.slug ?? null })
      s.followedEventIds.push(...mine.map(m => m.id))
    }
  }

  // ── News about their acts or coming to their city ──────────────────────
  const { data: storyRows } = await db.from('news_stories').select('id, slug, headline, artist_name, facts, score')
    .eq('status', 'published').eq('is_headline', true).gte('published_at', new Date(now.getTime() - 26 * 3_600_000).toISOString()).order('score', { ascending: false }).limit(40)
  const stories = ((storyRows ?? []) as Loose[]).map(s => ({ ...s, score: Number(s.score) || 0 })) as Array<AlertStoryFacts & { headline: string }>
  const seenStories = new Map<string, Set<string>>()
  if (stories.length) {
    const { data: hist } = await db.from('subscriber_alerts').select('email, story_ids').gte('sent_at', new Date(now.getTime() - 30 * 86_400_000).toISOString())
    for (const h of (hist ?? []) as Loose[]) { const set = seenStories.get(norm(h.email)) ?? new Set<string>(); for (const id of h.story_ids ?? []) set.add(id); seenStories.set(norm(h.email), set) }
  }
  const artistSlugsByEmail = new Map<string, { slugs: string[]; names: string[] }>()
  for (const f of follows) if (f.kind === 'artist') { const e = norm(f.email); const a = artistSlugsByEmail.get(e) ?? { slugs: [], names: [] }; a.slugs.push(f.targetSlug); a.names.push(f.targetName); artistSlugsByEmail.set(e, a) }

  // ── Picks near them, Mondays' on-sale round-up ─────────────────────────
  const pickCache = new Map<string, DailyShow[]>()
  const toShow = (e: Loose): DailyShow => ({ id: e.id, slug: e.slug, title: e.title, startISO: e.start_date, venueName: e.venue_name ?? null, city: e.venue_city ?? null,
    ticketsUrl: e.tickets_url ?? null, imageUrl: eventImageUrl(e.image_url, e.category, e.title) })
  async function picksFor(city: string | null): Promise<DailyShow[]> {
    const key = city ?? ''
    if (!pickCache.has(key)) {
      const rows = await fetchEventsThisWeek(pub, city ? { city, limit: 15 } : { limit: 24 })
      pickCache.set(key, rows.filter(e => e.category !== 'local' && !ATTRACTION.test(e.title) && !isPackageOrClassTitle(e.title) && Boolean(e.image_url)).map(toShow))
    }
    return pickCache.get(key)!
  }
  // Shows this week at venues within about 25 miles of their town (Chris, 21 Dec 2026): the top-up when their own town
  // is quiet. Never random shows from the other end of the country (a Bath subscriber was getting London and Leicester).
  const nearCache = new Map<string, DailyShow[]>()
  async function picksNear(city: string): Promise<DailyShow[]> {
    const key = city.toLowerCase()
    if (nearCache.has(key)) return nearCache.get(key)!
    let out: DailyShow[] = []
    try {
      const { data: own } = await pub.from('venues').select('lat, lng').ilike('city', city).not('lat', 'is', null).limit(500) as unknown as { data: Array<{ lat: number; lng: number }> | null }
      if (own?.length) {
        const lat = own.reduce((t, v) => t + v.lat, 0) / own.length, lng = own.reduce((t, v) => t + v.lng, 0) / own.length
        const { data: near } = await pub.from('venues').select('id, lat, lng').gte('lat', lat - 0.36).lte('lat', lat + 0.36).gte('lng', lng - 0.6).lte('lng', lng + 0.6).limit(2000) as unknown as { data: Array<{ id: string; lat: number; lng: number }> | null }
        const ids = (near ?? []).filter(v => distanceKm(lat, lng, v.lat, v.lng) <= 40).map(v => v.id)
        const rows: Loose[] = []
        for (let i = 0; i < ids.length && i < 600; i += 150) {
          const { data } = await pub.from('listed_events_with_venue').select('*').in('venue_id', ids.slice(i, i + 150))
            .gte('start_date', runISO).lt('start_date', new Date(now.getTime() + 7 * 86_400_000).toISOString()).in('status', LIVE_EVENT_STATUSES)
            .order('is_featured', { ascending: false }).order('venue_capacity', { ascending: false, nullsFirst: false }).limit(40)
          rows.push(...(data ?? []))
        }
        out = rows.filter(e => e.category !== 'local' && !ATTRACTION.test(e.title) && !isPackageOrClassTitle(e.title) && Boolean(e.image_url))
          .sort((a, b) => Number(b.is_featured) - Number(a.is_featured) || (b.venue_capacity ?? 0) - (a.venue_capacity ?? 0)).map(toShow)
      }
    } catch (err) {
      console.error('[daily-update] nearby picks failed', city, err)
    }
    nearCache.set(key, out)
    return out
  }
  let onSaleWeek: DailyShow[] = []
  if (monday) {
    const artists = await fetchAllArtists(pub)
    const groups = await fetchOnSaleThisWeek(pub, artists, { limit: 4 })
    onSaleWeek = groups.map(g => ({ id: g.events[0]?.id ?? g.slug, slug: g.events[0]?.slug ?? g.slug, title: g.artistName, startISO: g.onsale_date, venueName: null, city: null,
      imageUrl: g.image_url ?? g.dbArtist?.image_url ?? null, path: `/on-sale-this-week/${g.slug}`,
      line: `${g.saleType === 'presale' ? 'Presale' : 'On sale'} ${fmtOnSaleLabel(g.onsale_date)} · ${groupDateCount(g)} UK date${groupDateCount(g) === 1 ? '' : 's'}` }))
  }
  // Picks they had in the last six days are not repeated.
  const { data: recent } = await db.from('email_log').select('email, ref, summary').eq('kind', 'daily').gte('sent_at', new Date(now.getTime() - 6 * 86_400_000).toISOString())
  const recentPicks = new Map<string, Set<string>>(), sentToday = new Set<string>()
  for (const r of (recent ?? []) as Loose[]) {
    const e = norm(r.email)
    if (r.ref === day) sentToday.add(e)
    const set = recentPicks.get(e) ?? new Set<string>(); for (const p of r.summary?.picks ?? []) set.add(p.id); recentPicks.set(e, set)
  }

  // ── Build each person's email ──────────────────────────────────────────
  const plans: Array<{ p: Person; c: DailyContent; storyIds: string[] }> = []
  let skippedWeekly = 0, skippedEmpty = 0, skippedSent = 0
  for (const p of people.values()) {
    if (sentToday.has(p.email) && !opts.force) { skippedSent++; continue }
    if (p.weekly && !monday) { skippedWeekly++; continue }
    const sale = sales.get(p.email)
    const acts = artistSlugsByEmail.get(p.email)
    const sub: AlertSubscriber = { email: p.email, city: p.city, actNames: [...(acts?.names ?? []), ...(p.interest ? [p.interest] : [])], artistSlugs: acts?.slugs ?? [] }
    const seen = seenStories.get(p.email) ?? new Set<string>()
    const news: DailyNews[] = []
    for (const st of stories) {
      if (news.length >= MAX_NEWS || seen.has(st.id)) continue
      const m = matchStory(sub, st)
      if (m && m.reason !== 'big') news.push({ id: st.id, slug: st.slug, headline: st.headline, label: m.label })
    }
    const c: DailyContent = {
      email: p.email, city: p.city, weekly: p.weekly,
      sales: (sale?.items ?? []).sort((a, b) => a.atISO.localeCompare(b.atISO)).slice(0, MAX_SALES),
      newDates: newDates.get(p.email)?.acts ?? [],
      news,
      picks: [], picksTitle: p.city ? `This week in ${p.city}` : 'Big shows this week',
      onSaleWeek: p.subscriber ? onSaleWeek : [],
    }
    // Newsletter subscribers always get picks near them, so the email is never empty; follow-only people only hear
    // about what they follow (that is what they asked for).
    if (p.subscriber) {
      const exclude = new Set([...(recentPicks.get(p.email) ?? []), ...c.sales.map(s => s.eventId), ...c.newDates.flatMap(a => a.shows.map(s => s.id))])
      // Their town first, then within about 25 miles. Nobody without a town gets picks (they still get the Monday
      // round-up and anything about what they follow); a list of random shows across the UK is not relevant.
      let pool = p.city ? (await picksFor(p.city)).filter(s => !exclude.has(s.id)) : []
      if (pool.length < MAX_PICKS && p.city) pool = [...pool, ...(await picksNear(p.city)).filter(s => !exclude.has(s.id) && !pool.some(x => x.id === s.id))]
      if (p.city && !pool.some(s => s.city?.toLowerCase() === p.city!.toLowerCase())) c.picksTitle = `This week near ${p.city}`
      c.picks = pool.slice(0, MAX_PICKS)
    }
    if (!hasAnyContent(c) || !worthSending(c, now)) { skippedEmpty++; continue }
    plans.push({ p, c, storyIds: news.map(n => n.id) })
  }

  const overview = plans.slice(0, 25).map(({ p, c }) => `${mask(p.email)}${p.city ? ` (${p.city})` : ''}: ${[
    c.sales.length && `${c.sales.length} on sale`, c.newDates.length && `new dates: ${c.newDates.map(a => a.name).join(', ')}`,
    c.news.length && `${c.news.length} news`, c.onSaleWeek.length && 'Monday round-up', c.picks.length && `${c.picks.length} picks`].filter(Boolean).join(' · ')}`)
  const base = { mode, day, people: people.size, emails: plans.length, skippedWeekly, skippedEmpty, skippedSent, overview }
  if (opts.dry) return { success: true, dry: true, ...base }

  if (mode === 'preview') {
    // Three samples to hello@: the richest personal ones first. Nothing is logged against subscribers and nothing moves.
    const { data: had } = await db.from('email_log').select('id').eq('email', norm(PREVIEW_TO)).eq('kind', 'daily_preview').eq('status', 'sent').gte('sent_at', new Date(now.getTime() - 20 * 3_600_000).toISOString()).limit(1)
    if (had?.length && !opts.force) return { success: true, ...base, preview: 'already sent today' }
    const score = (c: DailyContent) => c.sales.length * 4 + c.newDates.length * 3 + c.news.length * 2 + (c.picks.length ? 1 : 0)
    const samples = [...plans].sort((a, b) => score(b.c) - score(a.c)).slice(0, 3)
    // 17 Dec 2026: the first run said "3 samples sent" but nothing arrived; Resend's answer was not checked. Now it is,
    // and each sample is logged with its Resend id or the error.
    let ok = 0
    const errors: string[] = []
    for (const { p, c } of samples) {
      const mail = buildDailyEmail(c, { unsubscribe: buildUnsubscribeLink(p.email), weekly: weeklyLink(p.email) }, now)
      const subject = `[PREVIEW for ${mask(p.email)}] ${mail.subject}`
      try {
        const id = await sendOne({ from: FROM_EMAIL, to: PREVIEW_TO, subject, html: mail.html, text: mail.text })
        ok++
        await db.from('email_log').insert({ email: norm(PREVIEW_TO), kind: 'daily_preview', ref: null, subject, summary: dailySummary(c), resend_id: id })
      } catch (err) {
        errors.push(String(err).slice(0, 300))
        console.error('[daily-update] preview send failed', err)
        await db.from('email_log').insert({ email: norm(PREVIEW_TO), kind: 'daily_preview', ref: null, subject, summary: { error: String(err).slice(0, 300) }, status: 'failed' })
      }
      await sleep(SEND_GAP_MS)
    }
    return { success: ok > 0, ...base, preview: `${ok} of ${samples.length} samples sent to ${PREVIEW_TO}`, errors }
  }

  let sent = 0, failed = 0
  for (const { p, c, storyIds } of plans) {
    const mail = buildDailyEmail(c, { unsubscribe: buildUnsubscribeLink(p.email), weekly: p.subscriber ? weeklyLink(p.email) : null }, now)
    try {
      const resendId = await sendOne({ from: FROM_EMAIL, to: p.email, subject: mail.subject, html: mail.html, text: mail.text,
        headers: listUnsubscribeHeaders(p.email), tags: [{ name: 'kind', value: 'daily' }] })
      sent++
      const stamp = new Date().toISOString()
      // Plain insert: the once-a-day index is partial (ref not null), which an upsert's ON CONFLICT cannot target.
      const { error: logErr } = await db.from('email_log').insert({ email: p.email, kind: 'daily', ref: day, subject: mail.subject, summary: dailySummary(c), resend_id: resendId })
      if (logErr) console.error('[daily-update] log failed', mask(p.email), logErr.message)
      const s = sales.get(p.email)
      if (s?.reminderOn.length) await db.from('event_reminders').update({ sent_at: stamp, onsale_sent_at: stamp }).in('id', s.reminderOn)
      if (s?.reminderPre.length) await db.from('event_reminders').update({ sent_at: stamp, presale_sent_at: stamp }).in('id', s.reminderPre)
      if (s?.followedEventIds.length) await db.from('subscriber_sends').upsert(s.followedEventIds.map(id => ({ email: p.email, kind: 'onsale', ref: id })), { onConflict: 'email,kind,ref', ignoreDuplicates: true })
      const fids = followIdsByEmail.get(p.email)
      if (fids?.length) await db.from('follows').update({ last_notified_at: runISO }).in('id', fids)
      if (storyIds.length) await db.from('subscriber_alerts').insert({ email: p.email, story_ids: storyIds, reasons: c.news.map(() => 'daily') })
    } catch (err) {
      failed++
      console.error('[daily-update] send failed', mask(p.email), err)
      await db.from('email_log').insert({ email: p.email, kind: 'daily_failed', ref: null, subject: mail.subject, summary: { error: String(err).slice(0, 300) }, status: 'failed' })
    }
    await sleep(SEND_GAP_MS)
  }
  return { success: failed === 0 || sent > 0, ...base, sent, failed }
}

function weeklyLink(email: string): string {
  return `https://www.theshowfinder.com/unsubscribe?email=${encodeURIComponent(email)}&weekly=1`
}

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const url = new URL(request.url)
  try {
    return NextResponse.json(await run({ dry: url.searchParams.get('dry') === '1', force: url.searchParams.get('force') === '1' }))
  } catch (err) {
    console.error('[daily-update]', err)
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 })
  }
}

// Admin -> Subscribers buttons: "What would go out today" (dry) and "Send me today's samples" (preview to hello@).
export async function POST(request: Request) {
  const store = await cookies()
  if (!process.env.ADMIN_PASSWORD || store.get('admin_token')?.value !== process.env.ADMIN_PASSWORD) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await request.json().catch(() => ({})) as { dry?: boolean }
  try {
    return NextResponse.json(await run({ dry: Boolean(body.dry), force: !body.dry, previewOnly: !body.dry }))
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 })
  }
}

export const GET = withJobRun('daily-update', handleGet)
