import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { withJobRun } from '@/lib/jobRuns'
import { fetchHtml, htmlText } from '@/lib/siteContact'
import { extractEmails } from '@/lib/outreachFind'
import { findNamedContact, personalAddress } from '@/lib/outreachContact'
import { outreachAreas } from '@/lib/outreachAreas'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

// Named-contact finder (outreach plan, 18 Dec 2026): for leads waiting for Chris's batch review ("to_check"), read the
// business's own website (home, about, team, contact pages) for the person to write to, and their own address when
// the site lists one. Works through the areas in the same order as the batch review (Admin → Outreach → Batch).
// Each lead is read once ("[contact checked]" in its notes). Nothing is sent from here.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any
const UA = 'TheShowFinderBot/1.0 (+https://www.theshowfinder.com/advertise; partners@theshowfinder.com)'
const PER_RUN = 30
const CONCURRENCY = 5
const MARK = '[contact checked]'

/** About, team and contact pages on the same site, people pages first. */
function peopleLinks(html: string, baseUrl: string): string[] {
  let base: URL
  try { base = new URL(baseUrl) } catch { return [] }
  const out: string[] = []
  for (const m of html.matchAll(/href="([^"#]+)"/gi)) {
    if (!/about|team|people|story|meet|who-we-are|contact|owner|founder/i.test(m[1])) continue
    try {
      const u = new URL(m[1], base)
      if (u.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) continue
      const s = u.toString().split('#')[0]
      if (!out.includes(s)) out.push(s)
    } catch { /* skip */ }
  }
  const rank = (s: string) => /team|people|meet|owner|founder/i.test(s) ? 0 : /about|story|who-we-are/i.test(s) ? 1 : 2
  return out.sort((a, b) => rank(a) - rank(b)).slice(0, 4)
}

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const params = new URL(request.url).searchParams
  const dry = params.get('dry') === '1'
  const db = createAdminClient() as Loose
  const areas = await outreachAreas(db)
  const { data } = await db.from('outreach_prospects').select('id, business_name, city, email, website, contact_name, notes')
    .eq('status', 'to_check').is('sent_via', null).not('website', 'is', null).not('notes', 'ilike', `%${MARK}%`).limit(2000)
  const order = new Map(areas.map((a, i) => [a.city, i]))
  const todo = ((data ?? []) as Loose[]).sort((a, b) => (order.get(a.city) ?? 999) - (order.get(b.city) ?? 999)).slice(0, PER_RUN)
  const results: string[] = []
  const work = async (p: Loose) => {
    const pages: string[] = []
    const home = await fetchHtml(p.website, UA)
    if (home) {
      pages.push(home)
      for (const link of peopleLinks(home, p.website)) { const h = await fetchHtml(link, UA, 6000); if (h) pages.push(h) }
    }
    const html = pages.join('\n')
    const found = home ? findNamedContact(htmlText(html), p.email) : null
    let email = p.email as string
    if (found && found.name.includes(' ')) {
      const domain = (p.email ?? '').split('@')[1] ?? ''
      const own = domain ? personalAddress(extractEmails(html), found.name, domain) : null
      if (own) email = own
    }
    const note = !home ? `${MARK} website didn't load` : found ? `${MARK} ${found.name}${found.role ? ` (${found.role})` : ''} from ${found.how}${email !== p.email ? `; their own address ${email} (was ${p.email})` : ''}` : `${MARK} no named person on their website`
    results.push(`${p.business_name}: ${note.replace(MARK, '').trim()}`)
    if (dry) return
    await db.from('outreach_prospects').update({
      ...(found && !p.contact_name ? { contact_name: found.name } : {}),
      ...(email !== p.email ? { email } : {}),
      notes: `${note}${p.notes ? ` | ${p.notes}` : ''}`.slice(0, 1500), updated_at: new Date().toISOString(),
    }).eq('id', p.id).eq('status', 'to_check')
  }
  let next = 0
  const started = Date.now()
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => { while (next < todo.length && Date.now() - started < 240_000) await work(todo[next++]) }))
  return NextResponse.json({ success: true, dry, read: results.length, named: results.filter(r => !/no named person|didn't load/.test(r)).length, results })
}

export const GET = withJobRun('outreach-contacts', handleGet)
