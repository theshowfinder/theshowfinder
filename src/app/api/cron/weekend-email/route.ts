import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resend, FROM_EMAIL, listUnsubscribeHeaders } from '@/lib/resend'
import { withJobRun } from '@/lib/jobRuns'
import { buildUnsubscribeLink } from '@/lib/newsletterContent'
import { buildWeekendEmail, weekendWindow, type WeekendShow } from '@/lib/weekendEmail'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

// Thursdays (vercel.json, 16:05 UTC): "This weekend in {city}" to every subscriber with a city, listing Friday to
// Sunday shows there that are on sale. Once per subscriber per weekend (subscriber_sends, migration 144). Cities
// with fewer than two such shows get nothing that week. ?dry=1 lists only.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any

async function handleGet(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const dry = new URL(request.url).searchParams.get('dry') === '1'
  const db = createAdminClient() as Loose
  const w = weekendWindow(new Date())
  const { data: subs, error } = await db.from('subscribers').select('email, city').is('unsubscribed_at', null).not('city', 'is', null)
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  const { data: done } = await db.from('subscriber_sends').select('email').eq('kind', 'weekend').eq('ref', w.key)
  const already = new Set(((done ?? []) as Array<{ email: string }>).map(d => d.email.toLowerCase()))
  const cities = [...new Set(((subs ?? []) as Array<{ city: string }>).map(s => s.city))]
  const showsByCity = new Map<string, WeekendShow[]>()
  for (const city of cities) {
    const { data } = await db.from('listed_events_with_venue').select('title, slug, start_date, venue_name, price_from, is_featured, image_url')
      .ilike('venue_city', city).eq('status', 'on_sale').gte('start_date', w.from).lt('start_date', w.to)
      .order('is_featured', { ascending: false }).order('venue_capacity', { ascending: false, nullsFirst: false }).limit(12)
    showsByCity.set(city, ((data ?? []) as Loose[]).map(e => ({ title: e.title, slug: e.slug, start: e.start_date, venue: e.venue_name, priceFrom: e.price_from != null ? Number(e.price_from) : null, featured: !!e.is_featured, image: e.image_url })))
  }
  let sent = 0, failed = 0, skipped = 0
  const preview: Loose[] = []
  for (const s of (subs ?? []) as Array<{ email: string; city: string }>) {
    if (already.has(s.email.toLowerCase())) { skipped++; continue }
    const mail = buildWeekendEmail(s.city, showsByCity.get(s.city) ?? [], buildUnsubscribeLink(s.email))
    if (!mail) { skipped++; continue }
    if (dry) { preview.push({ to: s.email.replace(/^(.{2}).*@/, '$1***@'), subject: mail.subject }); continue }
    try {
      const { error: e } = await resend.emails.send({ from: FROM_EMAIL, to: s.email, subject: mail.subject, html: mail.html, text: mail.text, headers: listUnsubscribeHeaders(s.email), tags: [{ name: 'kind', value: 'weekend' }] })
      if (e) throw new Error(JSON.stringify(e))
      await db.from('subscriber_sends').insert({ email: s.email.toLowerCase(), kind: 'weekend', ref: w.key })
      sent++
    } catch (err) { failed++; console.error('[weekend-email] send failed', err) }
  }
  return NextResponse.json({ success: true, dry, weekend: w.key, cities: Object.fromEntries([...showsByCity].map(([c, l]) => [c, l.length])), sent, failed, skipped, preview })
}

export const GET = withJobRun('weekend-email', handleGet)
