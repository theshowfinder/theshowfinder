import { NextResponse } from 'next/server'
import { withJobRun } from '@/lib/jobRuns'
import { loadTodo } from '@/lib/adminTodo'
import { buildTodoEmail } from '@/lib/adminTodoItems'
import { alertAdmin } from '@/lib/adminAlert'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

// Every morning (vercel.json, 08:07 UTC): one email to Chris listing what needs him today, most urgent first.
// Nothing is sent when nothing needs him. Instant alerts (src/lib/adminAlert.ts) still go out as things happen.
async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const dry = new URL(request.url).searchParams.get('dry') === '1'
  const items = await loadTodo('https://www.theshowfinder.com')
  const mail = buildTodoEmail(items)
  if (mail && !dry) await alertAdmin(mail.subject, mail.lines)
  return NextResponse.json({ success: true, dry, items: items.map(i => ({ key: i.key, urgency: i.urgency, count: i.count })), sent: !!mail && !dry })
}

export const GET = withJobRun('admin-digest', handleGet)
