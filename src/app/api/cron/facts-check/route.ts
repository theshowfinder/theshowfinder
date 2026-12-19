import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { withJobRun } from '@/lib/jobRuns'
import { pickKeeper, type DupRow } from '@/lib/factsCheck'
import { sellerCount } from '@/lib/pageValue'
import { cancelledByTitle, postponedByTitle } from '@/lib/ticketmasterStatus'

export const maxDuration = 120
export const dynamic = 'force-dynamic'

// Nightly facts check (06:40 UTC, after the imports; Chris, 18 Dec 2026: "always factual ... always monitoring").
// Fixes only what is certain, and reports the rest through the health panel and alert email (factsCheck.ts):
//  1. A show listed twice (same venue, same title, same start time): the copy with fewer sellers is merged into the
//     other, and any seller link only the copy had is kept on the main listing.
//  2. A live listing whose own title says CANCELLED or POSTPONED gets that status.
//  3. A headline news story whose shows are all past, cancelled or gone stops being a headline.
// ?dry=1 reports without changing anything.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any
const LINKS = ['tickets_url', 'see_tickets_affiliate_url', 'gigsberg_affiliate_url', 'stubhub_url', 'ttd_url', 'own_ticket_url'] as const

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const dry = new URL(request.url).searchParams.get('dry') === '1'
  const db = createAdminClient() as Loose
  const now = new Date().toISOString()
  const out = { merged: 0, statusFixed: 0, headlinesDropped: 0, samples: [] as string[] }

  // 1. Duplicates.
  const { data: groups, error: gErr } = await db.rpc('facts_duplicate_groups')
  if (gErr) return NextResponse.json({ success: false, error: `facts_duplicate_groups: ${gErr.message} (run migration 149)` }, { status: 500 })
  for (const g of (groups ?? []) as Array<{ ids: string[] }>) {
    const { data: rows } = await db.from('events').select(`id, title, source, created_at, ${LINKS.join(', ')}`).in('id', g.ids).is('merged_into', null)
    const list = (rows ?? []) as Loose[]
    if (list.length < 2) continue
    const keep = pickKeeper(list.map(r => ({ id: r.id, source: r.source, created_at: r.created_at, sellers: sellerCount(r) }) as DupRow))
    const keeper = list.find(r => r.id === keep.id)
    for (const r of list.filter(x => x.id !== keep.id)) {
      const fill: Record<string, string> = {}
      for (const k of LINKS) if (!keeper[k] && r[k]) { fill[k] = r[k]; keeper[k] = r[k] }
      if (out.samples.length < 20) out.samples.push(`merge: ${r.title} (${r.source ?? 'tm'}) -> ${keep.source ?? 'tm'}${Object.keys(fill).length ? ` +${Object.keys(fill).join(',')}` : ''}`)
      out.merged++
      if (dry) continue
      if (Object.keys(fill).length) await db.from('events').update({ ...fill, updated_at: now }).eq('id', keep.id)
      await db.from('events').update({ merged_into: keep.id, updated_at: now }).eq('id', r.id).is('merged_into', null)
    }
  }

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

  if (!dry && (out.merged || out.statusFixed || out.headlinesDropped)) {
    revalidatePath('/events/[slug]', 'page')
    revalidatePath('/cities/[city]', 'page')
    revalidatePath('/')
  }
  return NextResponse.json({ success: true, dry, ...out })
}

export const GET = withJobRun('facts-check', handleGet)
