import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resend, FROM_EMAIL } from '@/lib/resend'
import { dueWindow, groupRemindersByEmail, type DueReminder } from '@/lib/reminders'
import { buildReminderEmail } from '@/lib/reminderEmail'
import { withJobRun } from '@/lib/jobRuns'
import { reissuedEventIds } from '@/lib/onsaleReissued'
import { enrichWithTour } from '@/lib/reminderEnrich'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

const MAX_EMAILS_PER_RUN = 200

interface DueRow {
  id: string
  email: string
  events: {
    id: string
    slug: string
    title: string
    onsale_date: string
    status: string
    tickets_url: string | null
    presale_start: string | null
    presale_name: string | null
    venue: { name: string | null; city: string | null } | null
  }
}

// Daily: email everyone who asked to be reminded about a show going on sale in
// the next 24 hours (one email per address), then mark those reminders sent.
async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { fromISO, toISO } = dueWindow(new Date())
  const db = createAdminClient()
  const { data, error } = await db
    .from('event_reminders')
    .select('id, email, events!inner(id, slug, title, onsale_date, status, tickets_url, presale_start, presale_name, venue:venues(name, city))')
    .is('sent_at', null)
    .gte('events.onsale_date', fromISO)
    .lt('events.onsale_date', toISO)
    .in('events.status', ['upcoming', 'on_sale'])
    .limit(2000)

  if (error) {
    console.error('[event-reminders] query failed (has migration 050 been run?)', error.message)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  // Skip shows whose Ticketmaster on-sale date is a re-release or wrong: it is not a first sale, so "tickets go on sale soon" would be false.
  const dueRows = (data ?? []) as unknown as DueRow[]
  const reissued = await reissuedEventIds(db, dueRows.map(r => r.events.id))
  const tour = await enrichWithTour(db, dueRows.map(r => ({ id: r.events.id, onsale_date: r.events.onsale_date })))
  const rows: DueReminder[] = dueRows.filter(r => !reissued.has(r.events.id)).map(r => ({
    id: r.id,
    email: r.email,
    title: r.events.title,
    slug: r.events.slug,
    onsaleISO: r.events.onsale_date,
    venueName: r.events.venue?.name ?? null,
    city: r.events.venue?.city ?? null,
    ticketsUrl: r.events.tickets_url ?? null,
    presaleISO: r.events.presale_start ?? null,
    presaleName: r.events.presale_name ?? null,
    artistName: tour.get(r.events.id)?.artistName ?? null,
    artistSlug: tour.get(r.events.id)?.artistSlug ?? null,
    otherDates: tour.get(r.events.id)?.otherDates ?? 0,
  }))

  const batches = groupRemindersByEmail(rows).slice(0, MAX_EMAILS_PER_RUN)
  let sent = 0
  let failed = 0
  for (const batch of batches) {
    const mail = buildReminderEmail(batch.items)
    try {
      const { error: sendError } = await resend.emails.send({
        from: FROM_EMAIL,
        to: batch.email,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
      })
      if (sendError) throw new Error(JSON.stringify(sendError))
      const { error: markError } = await db
        .from('event_reminders')
        .update({ sent_at: new Date().toISOString() })
        .in('id', batch.reminderIds)
      if (markError) console.error('[event-reminders] could not mark sent', markError.message)
      sent++
    } catch (err) {
      failed++
      console.error('[event-reminders] send failed', err)
    }
  }

  return NextResponse.json({ due: rows.length, emails: batches.length, sent, failed })
}

export const GET = withJobRun('event-reminders', handleGet)
