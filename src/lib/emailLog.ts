// One row per email a subscriber gets (migration 145), so Admin -> Subscribers shows exactly what each person was
// sent. Never throws: a log write must not stop an email (or a sign-up).
import { createAdminClient } from '@/lib/supabase/admin'

export async function logEmail(row: { email: string; kind: string; subject: string; ref?: string | null; summary?: unknown; resendId?: string | null; status?: string }): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = createAdminClient() as any
    const { error } = await db.from('email_log').insert({
      email: row.email.trim().toLowerCase(), kind: row.kind, subject: row.subject, ref: row.ref ?? null,
      summary: row.summary ?? null, resend_id: row.resendId ?? null, status: row.status ?? 'sent',
    })
    if (error) console.error('[email-log]', error.message)
  } catch (err) {
    console.error('[email-log]', err)
  }
}
