import { NextResponse } from 'next/server'
import { parseEventPage, importedCount } from '@/lib/eventImport'
import { safeFetch } from '@/lib/safeFetch'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 15

// List your event, "paste your link": read the organiser's own event page and hand the details back to the form.
// Nothing is saved here. A few tries a minute per visitor (per server instance) is plenty for a real person.
const tries = new Map<string, number[]>()
function tooMany(ip: string): boolean {
  const now = Date.now()
  const recent = (tries.get(ip) ?? []).filter(t => now - t < 60_000)
  recent.push(now)
  tries.set(ip, recent)
  if (tries.size > 5000) tries.clear()
  return recent.length > 6
}

export async function POST(request: Request) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if (tooMany(ip)) return NextResponse.json({ error: 'Too many tries. Wait a minute, or fill the form in below.' }, { status: 429 })
  const { url } = await request.json().catch(() => ({})) as { url?: string }
  if (!url || typeof url !== 'string' || url.length > 2000) return NextResponse.json({ error: 'Paste the link to your event page.' }, { status: 400 })
  if (/facebook\.com|fb\.me|instagram\.com/i.test(url)) {
    return NextResponse.json({ error: 'Facebook and Instagram don’t let other sites read their pages. Fill the form in below, and add the link as your event web page.' }, { status: 422 })
  }
  const page = await safeFetch(url, { maxBytes: 2_000_000, accept: 'text/html,application/xhtml+xml' })
  if ('error' in page) return NextResponse.json({ error: `${page.error} You can fill the form in below instead.` }, { status: 422 })
  if (!/html/i.test(page.contentType)) return NextResponse.json({ error: 'That link isn’t a web page. Fill the form in below instead.' }, { status: 422 })
  const event = parseEventPage(page.body.toString('utf8'), page.url)
  const found = importedCount(event)
  if (!found) return NextResponse.json({ error: 'We couldn’t read any event details from that page. Fill the form in below instead.' }, { status: 422 })
  return NextResponse.json({ event, found })
}
