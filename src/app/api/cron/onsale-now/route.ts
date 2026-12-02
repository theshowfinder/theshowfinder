import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resend, FROM_EMAIL } from '@/lib/resend'
import { withJobRun } from '@/lib/jobRuns'
import { reissuedEventIds } from '@/lib/onsaleReissued'
import { enrichWithTour } from '@/lib/reminderEnrich'
import { buildNowEmail, groupNowByEmail, releasedJustNow, type NowItem } from '@/lib/onsaleNowEmail'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

// Every 10 minutes (vercel.json): "On sale now" / "Presale open now" to everyone with a reminder for a show whose
// tickets were released in the last 3 hours and who has not had that email yet (migration 143 columns
// onsale_sent_at / presale_sent_at). The morning reminder (event-reminders) still goes out earlier the same day.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any
const LOOKBACK_MIN = 180

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const dry = new URL(request.url).searchParams.get('dry') === '1'
  const db = createAdminClient() as Loose
  const now = Date.now()
  const from = new Date(now - LOOKBACK_MIN * 60_000).toISOString(), to = new Date(now).toISOString()
  const cols = 'id, email, events!inner(id, slug, title, status, onsale_date, presale_start, presale_name, tickets_url, venue:venues(name, city))'
  const [onsale, presale] = await Promise.all([
    db.from('event_reminders').select(cols).is('onsale_sent_at', null).gte('events.onsale_date', from).lte('events.onsale_date', to).in('events.status', ['upcoming', 'on_sale']).limit(2000),
    db.from('event_reminders').select(cols).is('presale_sent_at', null).is('onsale_sent_at', null).gte('events.presale_start', from).lte('events.presale_start', to).in('events.status', ['upcoming', 'on_sale']).limit(2000),
  ])
  if (onsale.error || presale.error) return NextResponse.json({ success: false, error: (onsale.error ?? presale.error).message }, { status: 500 })
  const all = [...(onsale.data ?? []), ...(presale.data ?? [])] as Loose[]
  const reissued = await reissuedEventIds(db, all.map(r => r.events.id))
  const tour = await enrichWithTour(db, all.map(r => ({ id: r.events.id, onsale_date: r.events.onsale_date })))
  const toItem = (r: Loose, kind: 'onsale' | 'presale'): NowItem => ({
    reminderId: r.id, email: r.email, kind, title: r.events.title, slug: r.events.slug, venueName: r.events.venue?.name ?? null, city: r.events.venue?.city ?? null,
    ticketsUrl: r.events.tickets_url ?? null, presaleName: r.events.presale_name ?? null, onsaleISO: r.events.onsale_date ?? null,
    artistName: tour.get(r.events.id)?.artistName ?? null, artistSlug: tour.get(r.events.id)?.artistSlug ?? null, otherDates: tour.get(r.events.id)?.otherDates ?? 0,
  })
  const items: NowItem[] = [
    ...((onsale.data ?? []) as Loose[]).filter(r => !reissued.has(r.events.id) && releasedJustNow(r.events.onsale_date, now, LOOKBACK_MIN)).map(r => toItem(r, 'onsale')),
    // A presale only counts if it is before general sale (otherwise the on-sale email covers it).
    ...((presale.data ?? []) as Loose[]).filter(r => releasedJustNow(r.events.presale_start, now, LOOKBACK_MIN) && (!r.events.onsale_date || Date.parse(r.events.presale_start) < Date.parse(r.events.onsale_date))).map(r => toItem(r, 'presale')),
  ]
  const batches = groupNowByEmail(items)
  if (dry) return NextResponse.json({ success: true, dry, emails: batches.map(b => ({ to: b.email, shows: b.items.map(i => `${i.kind}: ${i.title}`) })) })
  let sent = 0, failed = 0
  for (const b of batches) {
    const mail = buildNowEmail(b.items)
    try {
      const { error } = await resend.emails.send({ from: FROM_EMAIL, to: b.email, subject: mail.subject, html: mail.html, text: mail.text, tags: [{ name: 'kind', value: 'onsale_now' }] })
      if (error) throw new Error(JSON.stringify(error))
      const stamp = new Date().toISOString()
      const onIds = b.items.filter(i => i.kind === 'onsale').map(i => i.reminderId), preIds = b.items.filter(i => i.kind === 'presale').map(i => i.reminderId)
      if (onIds.length) await db.from('event_reminders').update({ onsale_sent_at: stamp }).in('id', onIds)
      if (preIds.length) await db.from('event_reminders').update({ presale_sent_at: stamp }).in('id', preIds)
      sent++
    } catch (err) {
      failed++
      console.error('[onsale-now] send failed', err)
    }
  }
  return NextResponse.json({ success: true, emails: batches.length, sent, failed })
}

export const GET = withJobRun('onsale-now', handleGet)
