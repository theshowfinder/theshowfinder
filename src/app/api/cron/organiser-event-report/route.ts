import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { withJobRun } from '@/lib/jobRuns'
import { emailOrganiser, SITE } from '@/lib/organiserPublish'
import { buildOrganiserReport, type ReportEvent } from '@/lib/organiserReport'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

// Daily (vercel.json): the morning after an organiser's event, email them how it did on TheShowFinder (views, clicks
// to their tickets, tickets through us), with a link to list the next one. Events that started 12-60 hours ago and
// have not been reported yet; one email per organiser. ?dry=1 lists only.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const dry = new URL(request.url).searchParams.get('dry') === '1'
  const db = createAdminClient() as Loose
  const now = Date.now()
  const { data: evs, error } = await db.from('events')
    .select('id, slug, title, start_date, is_featured, boost_until, organiser_id, organisers(id, name, email, plan, plan_status), event_stats(views, ticket_clicks, report_sent_at)')
    .eq('source', 'organiser').not('organiser_id', 'is', null)
    .gte('start_date', new Date(now - 60 * 3600_000).toISOString()).lte('start_date', new Date(now - 12 * 3600_000).toISOString())
    .limit(500)
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  const due = ((evs ?? []) as Loose[]).filter(e => e.organisers?.email && !(Array.isArray(e.event_stats) ? e.event_stats[0] : e.event_stats)?.report_sent_at)
  if (!due.length) return NextResponse.json({ success: true, dry, sent: 0 })

  const ids = due.map(e => e.id)
  const { data: tix } = await db.from('tickets').select('event_id, checked_in_at').in('event_id', ids)
  const sold = new Map<string, { tickets: number; checkedIn: number }>()
  for (const t of (tix ?? []) as Loose[]) {
    const s = sold.get(t.event_id) ?? { tickets: 0, checkedIn: 0 }
    s.tickets++; if (t.checked_in_at) s.checkedIn++
    sold.set(t.event_id, s)
  }
  const byOrganiser = new Map<string, Loose[]>()
  for (const e of due) byOrganiser.set(e.organiser_id, [...(byOrganiser.get(e.organiser_id) ?? []), e])

  let sent = 0
  const out: Loose[] = []
  for (const list of byOrganiser.values()) {
    const o = list[0].organisers
    const rows: ReportEvent[] = list.sort((a, b) => a.start_date.localeCompare(b.start_date)).map(e => {
      const st = Array.isArray(e.event_stats) ? e.event_stats[0] : e.event_stats
      return { title: e.title, slug: e.slug, views: st?.views ?? 0, clicks: st?.ticket_clicks ?? 0, tickets: sold.get(e.id)?.tickets ?? 0, checkedIn: sold.get(e.id)?.checkedIn ?? 0, featured: !!e.is_featured }
    })
    const mail = buildOrganiserReport({ name: o.name, promoter: o.plan === 'promoter' && o.plan_status === 'active', site: SITE }, rows)
    if (!mail) continue
    out.push({ to: o.email, subject: mail.subject })
    if (dry) continue
    try {
      await emailOrganiser(o.email, mail.subject, mail.text.split('\n'))
      sent++
      const stamp = new Date().toISOString()
      for (const e of list) await db.from('event_stats').upsert({ event_id: e.id, report_sent_at: stamp }, { onConflict: 'event_id' })
    } catch (err) {
      console.error('[organiser-event-report] send failed', o.email, err)
    }
  }
  return NextResponse.json({ success: true, dry, sent, emails: out })
}

export const GET = withJobRun('organiser-event-report', handleGet)
