import { resend, FROM_EMAIL } from '@/lib/resend'
import { adminAlertRecipients, alertSubject } from '@/lib/adminAlertRecipients'

/**
 * Email Chris that something needs his attention or has happened (Chris, 1 Dec 2026: "I need to get email alerts when
 * something needs my attention, like when people are listing their events or advertisers sign up").
 * Plain text, one short email per event. Never throws: an alert failing must never break the thing it reports.
 */
export async function alertAdmin(subject: string, lines: Array<string | null | undefined | false>, opts: { replyTo?: string } = {}): Promise<void> {
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL, to: adminAlertRecipients(), subject: alertSubject(subject),
      text: lines.filter((l): l is string => typeof l === 'string').join('\n'),
      ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
      tags: [{ name: 'kind', value: 'admin_alert' }],
    })
    if (error) console.error('[admin-alert] send failed', subject, error)
  } catch (err) {
    console.error('[admin-alert] send failed', subject, err)
  }
}
