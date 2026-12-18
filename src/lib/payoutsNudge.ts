// Organisers with paid tickets that can't go on sale because payouts aren't set up (Chris, 18 Dec 2026: "we need to
// make this process easy"; DJ SETS and Michael Llewellyn both started Stripe set-up in December and stopped part-way,
// and the Bohemians show passed with no tickets sold). Up to two friendly emails with the one link that finishes it
// (a day after listing, then three days later), and an alert to Chris with the first, so he can help in person.
// Emails are logged in email_log (kind 'payouts_nudge'), which is also how the job knows what it already sent.
import { createAdminClient } from '@/lib/supabase/admin'
import { alertAdmin } from '@/lib/adminAlert'
import { emailOrganiser, payoutsLink, SITE } from '@/lib/organiserPublish'
import { logEmail } from '@/lib/emailLog'
import { nudgeDue } from '@/lib/payoutsNudgeDue'

/* eslint-disable @typescript-eslint/no-explicit-any */

export async function nudgeUnfinishedPayouts(opts: { dryRun?: boolean } = {}): Promise<{ checked: number; sent: number; names: string[] }> {
  const db = createAdminClient() as any
  const now = Date.now()
  // Upcoming organiser shows with a paid ticket type.
  const { data: paid } = await db.from('ticket_types').select('price_pence, events!inner(id, title, start_date, organiser_id)')
    .gt('price_pence', 0).gte('events.start_date', new Date(now + 6 * 3_600_000).toISOString())
    .in('events.status', ['upcoming', 'on_sale']).is('events.merged_into', null).limit(2000)
  const byOrg = new Map<string, { title: string; start: string }>()
  for (const t of (paid ?? []) as any[]) {
    const e = t.events, cur = byOrg.get(e.organiser_id)
    if (!cur || e.start_date < cur.start) byOrg.set(e.organiser_id, { title: e.title, start: e.start_date })
  }
  const out = { checked: 0, sent: 0, names: [] as string[] }
  if (!byOrg.size) return out
  const { data: orgs } = await db.from('organisers').select('id, name, email, stripe_account_id, stripe_charges_enabled').in('id', [...byOrg.keys()])
  for (const o of (orgs ?? []) as any[]) {
    if (o.stripe_charges_enabled || !o.email) continue
    out.checked++
    const { data: sub } = await db.from('event_submissions').select('id, manage_token, created_at').eq('organiser_id', o.id).eq('status', 'approved').order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (!sub) continue
    const { data: logs } = await db.from('email_log').select('sent_at').eq('email', String(o.email).toLowerCase()).eq('kind', 'payouts_nudge')
    const due = nudgeDue(Date.parse(sub.created_at), ((logs ?? []) as any[]).map(l => Date.parse(l.sent_at)), now)
    if (!due) continue
    const show = byOrg.get(o.id)!
    const when = new Date(show.start).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' })
    const link = payoutsLink(sub.id, sub.manage_token)
    const started = !!o.stripe_account_id
    const subject = due === 1 ? `Your tickets for ${show.title} aren't on sale yet` : `Still time to sell tickets for ${show.title}`
    const lines = [
      `Hi ${o.name ?? 'there'},`,
      `${show.title} (${when}) is live on TheShowFinder, but your paid tickets can't go on sale until you ${started ? 'finish' : 'set up'} payouts.`,
      `It takes about 5 minutes on Stripe's secure page: your name, date of birth, address and the bank account you want paid into. Stripe pays you directly and you keep your full ticket price.`,
      `${started ? 'Finish' : 'Set up'} payouts here: ${link}`,
      `Stuck on a step, or rather we talk you through it? Just reply to this email and I'll help.`,
      `Chris\nTheShowFinder`,
    ]
    out.names.push(`${o.name} (nudge ${due})`)
    if (opts.dryRun) continue
    await emailOrganiser(o.email, subject, lines)
    await logEmail({ email: o.email, kind: 'payouts_nudge', subject, summary: { nudge: due, show: show.title, started } })
    out.sent++
    if (due === 1) {
      await alertAdmin(`Organiser hasn't finished payouts: ${o.name ?? o.email}`, [
        `${o.name ?? 'An organiser'} (${o.email}) has paid tickets for ${show.title} (${when}) that can't go on sale: payouts ${started ? 'started but not finished' : 'not started'}.`,
        `They've been sent a reminder with the link. A quick personal email or call usually gets this done.`,
        `${SITE}/admin/organisers`,
      ], { replyTo: o.email })
    }
  }
  return out
}
