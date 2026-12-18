// Sending side of outreach (kept apart from outreach.ts so the email text can be unit-tested without Resend).
// Two channels (12 Nov 2026): Resend (the visual email) and Chris's Zoho mailbox over SMTP (the same words as a plain,
// personal email: one at a time, a few each quarter hour), so outreach can grow without putting everything on Resend.
import nodemailer from 'nodemailer'
import { resend } from '@/lib/resend'
import type { Mailbox } from '@/lib/outreachMailboxes'
import { buildOutreachEmail, canEmail, unsubscribeUrl, OUTREACH_FROM, OUTREACH_REPLY_TO, type OutreachKind, type OutreachShow, type Prospect } from '@/lib/outreach'

export type SendResult = { ok: true; id?: string } | { ok: false; error: string; fatal?: boolean }

const unsubscribeHeaders = (p: Prospect) => ({
  'List-Unsubscribe': `<${unsubscribeUrl(p)}>, <mailto:${OUTREACH_REPLY_TO}?subject=unsubscribe>`,
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
})

export async function sendOutreachEmail(p: Prospect, kind: OutreachKind, show?: OutreachShow): Promise<SendResult> {
  if (!canEmail(p)) return { ok: false, error: 'not allowed to email this business (company type or status)' }
  const { subject, text, html } = buildOutreachEmail(p, kind, { show })
  const { data, error } = await resend.emails.send({
    // OUTREACH_FROM_ADDRESS (Vercel) moves outreach onto its own sending subdomain (e.g. partners@go.theshowfinder.com,
    // verified in Resend) so its reputation is kept apart from the newsletter and site emails on theshowfinder.com.
    from: process.env.OUTREACH_FROM_ADDRESS ? `TheShowFinder <${process.env.OUTREACH_FROM_ADDRESS}>` : OUTREACH_FROM,
    to: p.email,
    replyTo: OUTREACH_REPLY_TO,
    subject,
    text,
    html,
    headers: unsubscribeHeaders(p),
    tags: [{ name: 'kind', value: 'outreach' }],
  })
  return error ? { ok: false, error: JSON.stringify(error).slice(0, 300) } : { ok: true, id: data?.id }
}

/** Zoho SMTP is set up when ZOHO_SMTP_USER and ZOHO_SMTP_PASS (an app password) are in Vercel. */
export const zohoConfigured = () => Boolean(process.env.ZOHO_SMTP_USER && process.env.ZOHO_SMTP_PASS)

let transport: nodemailer.Transporter | null = null
function zoho() {
  transport ??= nodemailer.createTransport({
    host: process.env.ZOHO_SMTP_HOST || 'smtp.zoho.com',
    port: 465,
    secure: true,
    auth: { user: process.env.ZOHO_SMTP_USER!, pass: process.env.ZOHO_SMTP_PASS! },
  })
  return transport
}

export async function sendOutreachEmailZoho(p: Prospect, kind: OutreachKind, show?: OutreachShow, venueVisitors?: number): Promise<SendResult> {
  if (!canEmail(p)) return { ok: false, error: 'not allowed to email this business (company type or status)' }
  if (!zohoConfigured()) return { ok: false, error: 'Zoho is not set up (ZOHO_SMTP_USER / ZOHO_SMTP_PASS)', fatal: true }
  // Plain text only: reads like a person's email, which is what it is.
  const { subject, text } = buildOutreachEmail(p, kind, { show, venueVisitors })
  const user = process.env.ZOHO_SMTP_USER!
  try {
    const info = await zoho().sendMail({
      from: process.env.ZOHO_FROM || `Chris at TheShowFinder <${user}>`,
      to: p.email,
      replyTo: process.env.ZOHO_FROM || user,
      subject,
      text,
      headers: unsubscribeHeaders(p),
    })
    return { ok: true, id: info.messageId }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    // An authentication, limit or policy refusal stops Zoho for the day; a single bad address does not.
    const fatal = !/recipient|mailbox unavailable|user unknown|no such user|550 5\.1\.1/i.test(msg)
    return { ok: false, error: msg.slice(0, 300), fatal }
  }
}

/** A plain email from Chris's Zoho mailbox (used by backlink outreach). */
export async function zohoSendPlain(m: { to: string; subject: string; text: string; headers?: Record<string, string> }): Promise<SendResult> {
  if (!zohoConfigured()) return { ok: false, error: 'Zoho is not set up (ZOHO_SMTP_USER / ZOHO_SMTP_PASS)', fatal: true }
  const user = process.env.ZOHO_SMTP_USER!
  try {
    const info = await zoho().sendMail({ from: process.env.ZOHO_FROM || `Chris at TheShowFinder <${user}>`, to: m.to, replyTo: process.env.ZOHO_FROM || user, subject: m.subject, text: m.text, headers: m.headers })
    return { ok: true, id: info.messageId }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    const fatal = !/recipient|mailbox unavailable|user unknown|no such user|550 5\.1\.1/i.test(msg)
    return { ok: false, error: msg.slice(0, 300), fatal }
  }
}

// Extra outreach mailboxes on their own domains (outreachMailboxes.ts): the same plain personal email as Zoho.
const mailboxTransports = new Map<string, nodemailer.Transporter>()
function mailboxTransport(m: Mailbox) {
  let t = mailboxTransports.get(m.user)
  if (!t) {
    t = nodemailer.createTransport({ host: m.host, port: m.port, secure: m.port === 465, auth: { user: m.user, pass: m.pass } })
    mailboxTransports.set(m.user, t)
  }
  return t
}

export async function sendOutreachEmailMailbox(m: Mailbox, p: Prospect, kind: OutreachKind, show?: OutreachShow, venueVisitors?: number): Promise<SendResult> {
  if (!canEmail(p)) return { ok: false, error: 'not allowed to email this business (company type or status)' }
  const { subject, text } = buildOutreachEmail(p, kind, { show, venueVisitors })
  try {
    const info = await mailboxTransport(m).sendMail({ from: m.from, to: p.email, replyTo: m.replyTo, subject, text, headers: unsubscribeHeaders(p) })
    return { ok: true, id: info.messageId }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    const fatal = !/recipient|mailbox unavailable|user unknown|no such user|550 5\.1\.1/i.test(msg)
    return { ok: false, error: msg.slice(0, 300), fatal }
  }
}

/** Admin check (27 Nov 2026): signs in to each outreach mailbox and sends one test email to `to`, so a wrong app
 *  password or blocked SMTP shows up before the warm-up start date, not on the first real send. */
export async function testOutreachMailboxes(mailboxes: Mailbox[], to: string): Promise<Array<{ user: string; ok: boolean; error?: string }>> {
  const out: Array<{ user: string; ok: boolean; error?: string }> = []
  for (const m of mailboxes) {
    try {
      const t = mailboxTransport(m)
      await t.verify()
      await t.sendMail({ from: m.from, to, replyTo: m.replyTo, subject: `Mailbox test: ${m.user}`, text: `This is a test from ${m.user}, sent from Admin > Outreach. If you can read this, the mailbox is ready for outreach from ${m.start}.` })
      out.push({ user: m.user, ok: true })
    } catch (e) {
      out.push({ user: m.user, ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 160) })
    }
  }
  return out
}
