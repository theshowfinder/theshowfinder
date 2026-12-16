import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resend, FROM_EMAIL } from '@/lib/resend'
import { buildFollowAlerts } from '@/lib/follows'
import { loadFollowData } from '@/lib/followAlertData'
import { buildFollowAlertEmail } from '@/lib/followEmail'
import { buildUnsubscribeLink } from '@/lib/newsletterContent'
import { withJobRun } from '@/lib/jobRuns'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

const MAX_EMAILS_PER_RUN = 150

// Replaced by the daily subscriber email (daily-update) on 16 Dec 2026 and no longer scheduled; kept for a manual run.
// Daily: for everyone following an artist or venue, email the shows added since
// we last looked (one email per address). A follower's clock only moves forward
// once their email went out, so a failed or deferred send is retried next run.
async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const runISO = new Date().toISOString()
  const db = createAdminClient()
  let follows, shows
  try { ({ follows, shows } = await loadFollowData(db, runISO)) } catch (err) {
    console.error('[follow-alerts]', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 })
  }
  if (follows.length === 0) return NextResponse.json({ follows: 0, emails: 0, sent: 0, failed: 0 })

  const batches = buildFollowAlerts(follows, shows, runISO)
  const toSend = batches.slice(0, MAX_EMAILS_PER_RUN)
  const deferred = new Set(batches.slice(MAX_EMAILS_PER_RUN).map(b => b.email))

  let sent = 0
  let failed = 0
  const failedEmails = new Set<string>()
  for (const batch of toSend) {
    const mail = buildFollowAlertEmail(batch, buildUnsubscribeLink(batch.email))
    try {
      const { error: sendError } = await resend.emails.send({
        from: FROM_EMAIL, to: batch.email, subject: mail.subject, html: mail.html, text: mail.text,
      })
      if (sendError) throw new Error(JSON.stringify(sendError))
      sent++
    } catch (err) {
      failed++
      failedEmails.add(batch.email)
      console.error('[follow-alerts] send failed', err)
    }
  }

  // Move everyone's clock forward except addresses whose email failed or was
  // deferred to the next run.
  const advance = follows
    .filter(f => {
      const e = f.email.trim().toLowerCase()
      return !failedEmails.has(e) && !deferred.has(e)
    })
    .map(f => f.id)
  for (let i = 0; i < advance.length; i += 500) {
    const { error } = await db.from('follows').update({ last_notified_at: runISO }).in('id', advance.slice(i, i + 500))
    if (error) console.error('[follow-alerts] could not advance follows', error.message)
  }

  return NextResponse.json({ follows: follows.length, newShows: shows.length, emails: batches.length, sent, failed, deferred: deferred.size })
}

export const GET = withJobRun('follow-alerts', handleGet)
