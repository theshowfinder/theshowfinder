'use server'

import { revalidatePath } from 'next/cache'
import { requireAdmin } from '@/lib/admin-auth'
import { createAdminClient } from '@/lib/supabase/admin'

type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any

/** The daily email's switch: 'preview' (samples to hello@ only), 'live' (everyone), 'off'. */
export async function setDailyModeAction(form: FormData) {
  await requireAdmin()
  const mode = String(form.get('mode') ?? '')
  if (!['off', 'preview', 'live'].includes(mode)) return
  const db = createAdminClient() as Loose
  await db.from('email_settings').upsert({ id: 1, daily_mode: mode, updated_at: new Date().toISOString() }, { onConflict: 'id' })
  revalidatePath('/admin/subscribers')
}
