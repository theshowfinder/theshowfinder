// Joins pages that are one performance: the nightly job, and a person's "same show" on the Decisions page.
// What may be joined is decided in mergePlan.ts on the shared rules, never here. Nothing is deleted: a page that goes gets
// merged_into = the page that stays (migration 090), leaves the lists, and its address leads to the other.
//   - Seller links, acts, saved events, reminders and news move to the page that stays. Two pages with different links of
//     one seller are not joined by a job: a person is asked. Extras (parking, hotels) bring no links: a parking ticket
//     must not become the show's button.
//   - An organiser's page, or any page with our own ticket types, orders or codes, is never joined by a job, and never made
//     to lead elsewhere by anyone: nothing here moves a checkout or a booking.
//   - Just before each join the pages are read again: still there, unchanged, not hidden, not ruled out by a person.
//   - A council or tourism copy's own page is kept as information (info_links), not as a seller.
//
// REPORT-ONLY UNTIL SWITCHED ON: nothing is written by a job unless EVENT_MERGE is exactly "live" in the environment.
import { createAdminClient } from '@/lib/supabase/admin'
import { readOnlyDb } from '@/lib/readOnlyDb'
import { LIVE_EVENT_STATUSES } from '@/lib/listedEvents'
import { loadSellerSite, type Loose } from '@/lib/sellerJobs'
import { londonDay } from '@/lib/performanceIdentity'
import { DIRECT_TABLES, MERGE_COLUMNS, organiserPage, sellerEvidence, toPlanEvents } from '@/lib/mergeInput'
import { BUTTONS, buttonClash, isLocal, planNightlyMerges, type Buttons, type Fold, type MergeQuestion } from '@/lib/mergePlan'
import { everyRow } from '@/lib/everyRow'
import type { DayRow, FestivalPlan } from '@/lib/multiDay'
import { clock } from '@/lib/sellerPages'

export const mergeWritesOn = () => process.env.EVENT_MERGE === 'live'
/** Pages joined in one run. More than this is not believed: then none is. */
export const MAX_FOLDS = 150
/** New questions put to a person in one run. */
export const MAX_QUESTIONS = 50

interface InfoLink { source: string | null; url: string; from_event_id: string }
type MergeRow = Record<string, unknown> & { id: string; slug: string; title: string; status: string; source: string | null; start_date: string; merged_into: string | null; venue_id: string | null; organiser_id: string | null; own_ticket_url: string | null; info_links: InfoLink[] | null }
const LINKS = BUTTONS
/** What belongs to a link and goes with it, so that a moved button still says "from £X" straight away. */
const WITH: Partial<Record<keyof typeof LINKS, string[]>> = { gigsberg_affiliate_url: ['gigsberg_url', 'gigsberg_inventory_status', 'resale_from'], stubhub_url: ['stubhub_from'], ttd_url: ['ttd_price'] }
const CATALOGUE: Partial<Record<keyof typeof LINKS, string>> = { see_tickets_affiliate_url: 'see_tickets_catalogue_events', gigsberg_affiliate_url: 'gigsberg_catalogue_events', stubhub_url: 'stubhub_catalogue_events', ttd_url: 'ttd_catalogue' }
const COLUMNS = `id, slug, title, status, source, start_date, merged_into, venue_id, own_ticket_url, info_links, organiser_id, gigsberg_url, gigsberg_inventory_status, resale_from, stubhub_from, ttd_price, ${Object.keys(LINKS).join(', ')}`

async function done<T = unknown>(what: string, q: PromiseLike<{ data?: T | null; error: { message: string } | null }>): Promise<T | null> {
  const { data, error } = await q
  if (error) throw new Error(`${what}: ${error.message}`)
  return data ?? null
}

/**
 * Moves everything that belongs to the show from `dup` onto `keep`, then points dup there. That comes last: cut short before
 * it, both pages still stand and the next run finishes the same join.
 */
async function join(db: Loose, keep: MergeRow, dup: MergeRow, rule: Fold['rule']): Promise<{ moved: string[]; clashes: string[] }> {
  const patch: Record<string, unknown> = {}, moved: string[] = [], clashes: string[] = [], follow: string[] = []
  if (rule === 'same performance') {
    for (const k of Object.keys(LINKS) as Array<keyof typeof LINKS>) {
      const mine = keep[k], theirs = dup[k]
      if (!theirs) continue
      if (!mine) { patch[k] = theirs; moved.push(LINKS[k]); for (const f of WITH[k] ?? []) if (keep[f] == null && dup[f] != null) patch[f] = dup[f] }
      // Only after a person's decision: a job leaves such a pair alone. (Ticketmaster's stays on offer on the kept page.)
      else if (mine !== theirs && k !== 'tickets_url') { clashes.push(`${LINKS[k]}: kept event has ${mine}, duplicate has ${theirs}`); continue }
      if (CATALOGUE[k]) follow.push(CATALOGUE[k]!)
    }
    if (dup.own_ticket_url && isLocal(dup.source)) {
      const info = keep.info_links ?? []
      if (!info.some(l => l.url === dup.own_ticket_url)) patch.info_links = [...info, { source: dup.source, url: dup.own_ticket_url, from_event_id: dup.id }]
    } else if (dup.own_ticket_url && !keep.own_ticket_url) { patch.own_ticket_url = dup.own_ticket_url; moved.push('own tickets') }
  }
  if (Object.keys(patch).length) { await done(`links of ${keep.id}`, db.from('events').update(patch).eq('id', keep.id)); Object.assign(keep, patch) }
  for (const t of follow) await done(t, db.from(t).update({ matched_event_id: keep.id }).eq('matched_event_id', dup.id))
  if (follow.includes('gigsberg_catalogue_events')) {
    const has = await done('gigsberg links', db.from('gigsberg_event_links').select('event_id').eq('event_id', keep.id).maybeSingle())
    if (!has) await done('gigsberg links', db.from('gigsberg_event_links').update({ event_id: keep.id }).eq('event_id', dup.id))
  }
  if (rule === 'same performance') {
    const acts = await done<Array<Record<string, unknown>>>('acts', db.from('event_artists').select('artist_id, is_headliner, order').eq('event_id', dup.id))
    if (acts?.length) await done('acts', db.from('event_artists').upsert(acts.map(a => ({ ...a, event_id: keep.id })), { onConflict: 'event_id,artist_id', ignoreDuplicates: true }))
  }
  // Saved events and reminders: move unless the person already has the kept event.
  for (const f of await done<Array<{ user_id: string }>>('saved events', db.from('user_favorites').select('user_id').eq('event_id', dup.id)) ?? []) {
    const has = await done('saved events', db.from('user_favorites').select('user_id').eq('event_id', keep.id).eq('user_id', f.user_id).maybeSingle())
    if (!has) await done('saved events', db.from('user_favorites').update({ event_id: keep.id }).eq('event_id', dup.id).eq('user_id', f.user_id))
  }
  await done('reminders', db.from('event_reminders').update({ event_id: keep.id }).eq('event_id', dup.id).is('sent_at', null))
  for (const s of await done<Array<{ id: string; event_ids: string[] }>>('news', db.from('news_stories').select('id, event_ids').contains('event_ids', [dup.id])) ?? [])
    await done('news', db.from('news_stories').update({ event_ids: [...new Set(s.event_ids.map(id => id === dup.id ? keep.id : id))] }).eq('id', s.id))
  await done(`page ${dup.id}`, db.from('events').update({ merged_into: keep.id }).eq('id', dup.id).is('merged_into', null))
  return { moved, clashes }
}

const readRows = async (db: Loose, ids: string[]) => new Map(((await done<MergeRow[]>('the pages to join', db.from('events').select(COLUMNS).in('id', ids))) ?? []).map(e => [e.id, e]))
/** Which of these events people buy or hold tickets for with us. */
async function sellsItself(db: Loose, rows: MergeRow[]): Promise<Set<string>> {
  const out = new Set(rows.filter(organiserPage).map(r => r.id))
  for (const t of DIRECT_TABLES) for (const r of await done<Array<{ event_id: string }>>(t, db.from(t).select('event_id').in('event_id', rows.map(r => r.id)).limit(1000)) ?? []) out.add(r.event_id)
  return out
}
/** Read right before a job joins pages: why it must not, or null. Every automatic join goes through here. */
async function holdBack(db: Loose, rows: MergeRow[]): Promise<string | null> {
  const ids = rows.map(r => r.id)
  const hidden = await done<Array<{ event_id: string }>>('hidden pages', db.from('listing_hides').select('event_id').in('event_id', ids))
  if (hidden?.length) return 'one of the pages is hidden'
  const no = await done<Array<{ event_ids: string[] }>>('earlier decisions', db.from('event_merge_reviews').select('event_ids').eq('status', 'not_duplicate').overlaps('event_ids', ids))
  if (no?.some(r => r.event_ids.length === 1 || r.event_ids.filter(i => ids.includes(i)).length > 1)) return 'a person said these are not the same show'
  if ((await sellsItself(db, rows)).size) return 'one of the pages sells tickets itself'
  return null
}
const LIVE = (s: string) => LIVE_EVENT_STATUSES.includes(s)

const ask = (db: Loose, kind: 'duplicate_group' | 'link_clash', key: string, ids: string[], keep: string, reasons: string[], summary: unknown) =>
  done('questions', db.from('event_merge_reviews').upsert({ kind, group_key: key, event_ids: ids, suggested_keep_id: keep, reasons, summary }, { onConflict: 'group_key', ignoreDuplicates: true }))

export interface MergeRun {
  reportOnly: boolean
  /** failed: nothing was written, on purpose. partial: some of it was not; see problems. */
  outcome: 'ok' | 'partial' | 'failed'
  problems: string[]
  events: number
  folds: Record<Fold['rule'], number>
  merged: number; linksMoved: number
  /** Changed, hidden, ruled out or given a checkout since they were read: left alone. */
  skipped: number
  questions: number; questionsAsked: number; extrasLeft: number; ruledOut: number
  changedRows: number | null
  readMs: number; planMs: number; durationMs: number; memoryMb: number
  /** Every join and question, in a report-only run. */
  lines?: string[]
}

export async function mergeDuplicatePages(opts: { dryRun?: boolean; deadlineMs?: number } = {}): Promise<MergeRun> {
  const t0 = Date.now(), live = mergeWritesOn() && !opts.dryRun, db: Loose = live ? createAdminClient() : readOnlyDb(createAdminClient())
  const [s, ticketed, decided] = await Promise.all([
    loadSellerSite(db, MERGE_COLUMNS),
    Promise.all(DIRECT_TABLES.map(t => everyRow<{ id: string; event_id: string }>(db, t, 'id, event_id', `our own ${t}`))).then(all => new Set(all.flat().map(r => r.event_id))),
    done<Array<{ event_ids: string[] }>>('earlier decisions', db.from('event_merge_reviews').select('event_ids').eq('status', 'not_duplicate').limit(1000)),
  ])
  const events = toPlanEvents(s.site.events, s.book, ticketed), byId = new Map(events.map(e => [e.id, e])), read = Date.now()
  const plan = planNightlyMerges(events, new Set(s.site.hides), (decided ?? []).map(d => d.event_ids), sellerEvidence(s.catalogues, s.book, s.now))
  const say = (id: string) => { const e = byId.get(id)!; return `${e.title} | ${e.venue.name ?? 'no venue'} | ${londonDay(e.start_date)} ${clock(e.start_date)} [${e.source ?? 'ticketmaster'}]` }
  const run: MergeRun = {
    reportOnly: !live, outcome: 'ok', problems: [], events: events.length, folds: { 'same performance': 0, extra: 0, relisted: 0 }, merged: 0, linksMoved: 0, skipped: 0,
    questions: plan.questions.length, questionsAsked: 0, extrasLeft: plan.extrasLeft, ruledOut: plan.ruledOut, changedRows: null, readMs: read - t0, planMs: Date.now() - read, durationMs: 0, memoryMb: 0,
  }
  for (const f of plan.folds) run.folds[f.rule]++
  const problem = (what: string) => { run.outcome = 'partial'; if (run.problems.length < 30) run.problems.push(what); console.error('[event-merge]', what) }
  if (plan.folds.length > MAX_FOLDS) { run.outcome = 'failed'; run.problems.push(`${plan.folds.length} pages would be joined, over the limit of ${MAX_FOLDS}: none was`) }
  else if (live) {
    const late = () => !!opts.deadlineMs && Date.now() > opts.deadlineMs
    for (const [i, f] of plan.folds.entries()) {
      if (late()) { problem(`stopped at the time limit: ${plan.folds.length - i} joins left for the next run`); break }
      try { await foldNow(db, f, run) } catch (e) { problem(`${say(f.drop)} not joined: ${e instanceof Error ? e.message : String(e)}`) }
    }
    try { if (!late()) await askNow(db, plan.questions, run, id => byId.get(id)!) } catch (e) { problem(e instanceof Error ? e.message : String(e)) }
    if (run.merged) {
      const { data, error } = await db.rpc('refresh_event_canonical')
      if (error) problem(`refresh_event_canonical: ${error.message}`); else run.changedRows = data ?? null
    }
  }
  if (!live) run.lines = [...plan.folds.map(f => `${f.rule}: ${say(f.drop)} -> ${say(f.keep)} (${f.why})`), ...plan.questions.map(q => `question: ${q.ids.map(say).join(' ?= ')} (${q.why})`)]
  run.durationMs = Date.now() - t0; run.memoryMb = Math.round(process.memoryUsage().rss / 1048576)
  console.log(`[event-merge] ${JSON.stringify({ ...run, lines: undefined })}`)
  return run

  async function foldNow(c: Loose, f: Fold, r: MergeRun) {
    // As they are now, not as they were when the plan was made.
    const rows = await readRows(c, [f.keep, f.drop]), keep = rows.get(f.keep), dup = rows.get(f.drop)
    const same = (x: MergeRow | undefined, id: string) => { const was = byId.get(id)!; return !!x && !x.merged_into && x.status === was.status && x.title === was.title && x.venue_id === s.site.events.find(e => e.id === id)!.venue_id && Date.parse(x.start_date) === Date.parse(was.start_date) }
    if (!same(keep, f.keep) || !same(dup, f.drop)) { r.skipped++; return }
    const why = await holdBack(c, [keep!, dup!]) ?? (f.rule === 'same performance' && buttonClash(keep! as unknown as Buttons, dup! as unknown as Buttons).length ? 'their ticket links differ by now' : null)
    if (why) { r.skipped++; console.log(`[event-merge] left alone, ${why}: ${say(f.drop)}`); return }
    const { moved } = await join(c, keep!, dup!, f.rule)
    r.merged++; r.linksMoved += moved.length
  }
}

async function askNow(db: Loose, questions: MergeQuestion[], run: MergeRun, page: (id: string) => { id: string; slug: string; title: string; start_date: string; venue: { name: string | null }; source: string | null }) {
  const asked = new Set<string>()
  for (let i = 0; i < questions.length; i += 50) for (const r of await done<Array<{ group_key: string }>>('questions', db.from('event_merge_reviews').select('group_key').in('group_key', questions.slice(i, i + 50).map(q => q.ids.join(',')))) ?? []) asked.add(r.group_key)
  for (const q of questions.filter(x => !asked.has(x.ids.join(','))).slice(0, MAX_QUESTIONS)) {
    await ask(db, 'duplicate_group', q.ids.join(','), q.ids, q.keep, [q.why], { keep: { id: q.keep, slug: page(q.keep).slug, why: 'the best source that gives a time' }, events: q.ids.map(page).map(e => ({ id: e.id, slug: e.slug, title: e.title, start: e.start_date, venue: e.venue.name, source: e.source ?? 'ticketmaster' })) })
    run.questionsAsked++
  }
}

/** What a job believed about a page when it decided. */
export interface Believed { id: string; title: string; start_date: string; venue_id: string | null }
const stillSo = (r: MergeRow | undefined, was: Believed) => !!r && !r.merged_into && LIVE(r.status) && r.title === was.title && r.venue_id === was.venue_id && Date.parse(r.start_date) === Date.parse(was.start_date)

/** Joins one page into another for a job that settled it by other means (the league's fixture list). Null, or why it did not. */
export async function foldPage(db: Loose, keepWas: Believed, dropWas: Believed): Promise<string | null> {
  const rows = await readRows(db, [keepWas.id, dropWas.id]), keep = rows.get(keepWas.id), dup = rows.get(dropWas.id)
  if (!stillSo(keep, keepWas) || !stillSo(dup, dropWas)) return 'changed since it was read'
  const clash = buttonClash(keep as unknown as Buttons, dup as unknown as Buttons)
  const why = await holdBack(db, [keep!, dup!]) ?? (clash.length ? clash.join(' and ') : null)
  if (why) return why
  await join(db, keep!, dup!, 'same performance')
  return null
}

/**
 * The days of one festival on one page: the explicit rule of multiDay.ts, apart from the merges above. Nothing moves, each day
 * keeps its tickets, and the page that stays lists them. Undoes only what this same rule did before. Null, or why it did not.
 */
export async function foldFestival(db: Loose, plan: FestivalPlan<DayRow>): Promise<string | null> {
  const pages = [plan.keep, ...plan.fold], rows = await readRows(db, pages.map(p => p.id))
  for (const p of pages) { const r = rows.get(p.id); if (!r || !LIVE(r.status) || r.title !== p.title || r.venue_id !== p.venue_id || Date.parse(r.start_date) !== Date.parse(p.start_date) || (r.merged_into ?? null) !== (p.merged_into ?? null)) return 'changed since it was read' }
  const why = await holdBack(db, [...rows.values()])
  if (why) return why
  const joined = pages.filter(p => p.merged_into).map(p => p.id)
  if (joined.length && (await done<unknown[]>('earlier decisions', db.from('event_merge_reviews').select('id').eq('status', 'merged').overlaps('event_ids', joined).limit(1)))?.length) return 'a person joined one of these pages'
  // First the page that stays, so that no day ever leads to one that leads on.
  if (plan.keep.merged_into) await done(`page ${plan.keep.id}`, db.from('events').update({ merged_into: null, updated_at: new Date().toISOString() }).eq('id', plan.keep.id).eq('merged_into', plan.keep.merged_into))
  for (const p of plan.fold) {
    const q = db.from('events').update({ merged_into: plan.keep.id, updated_at: new Date().toISOString() }).eq('id', p.id)
    await done(`page ${p.id}`, p.merged_into ? q.eq('merged_into', p.merged_into) : q.is('merged_into', null))
  }
  return null
}

/**
 * A person's decision from the admin Decisions page: merge `dupIds` into `keepId`, exactly as the nightly job would. Not
 * held back by the switch: a person said so.
 */
export async function mergeEventsInto(keepId: string, dupIds: string[], opts: { refreshCanonical?: boolean } = {}): Promise<{ merged: number; clashes: string[] }> {
  const db: Loose = createAdminClient(), ids = [...new Set(dupIds.filter(id => id && id !== keepId))]
  const rows = await readRows(db, [keepId, ...ids]), keep = rows.get(keepId)
  if (!keep) throw new Error('The event to keep no longer exists')
  if (keep.merged_into) throw new Error('The event to keep has itself been merged into another one')
  const ours = await sellsItself(db, ids.flatMap(id => rows.get(id) ?? []))
  if (ours.size) throw new Error(`Not merged: "${rows.get([...ours][0])!.title}" sells tickets on its own page, which would stop working. Keep that page instead`)
  let merged = 0
  const clashes: string[] = []
  for (const id of ids) {
    const dup = rows.get(id)
    if (!dup || dup.merged_into) continue
    clashes.push(...(await join(db, keep, dup, 'same performance')).clashes)
    merged++
  }
  if (merged && opts.refreshCanonical !== false) await done('refresh_event_canonical', db.rpc('refresh_event_canonical'))
  return { merged, clashes }
}
