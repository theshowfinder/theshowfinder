// The order outreach works through areas (outreach plan, 18 Dec 2026: "we work through area by area"): areas with
// leads waiting for review, busiest first by the number of shows on our site there in the next 60 days (our best
// stand-in for visitors until per-venue visitor numbers are stored), then by leads waiting. Shared by the batch
// review page and the named-contact finder, so the finder reads the area Chris will review next.
import { LISTED_EVENTS_VIEW } from '@/lib/listedEvents'

type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any
export interface OutreachArea { city: string; waiting: number; named: number; checked: number; shows: number }

export async function outreachAreas(db: Loose): Promise<OutreachArea[]> {
  const { data } = await db.from('outreach_prospects').select('city, contact_name, notes').eq('status', 'to_check').is('sent_via', null).limit(5000)
  const byCity = new Map<string, OutreachArea>()
  for (const r of (data ?? []) as Array<{ city: string; contact_name: string | null; notes: string | null }>) {
    const a = byCity.get(r.city) ?? { city: r.city, waiting: 0, named: 0, checked: 0, shows: 0 }
    a.waiting++
    if (r.contact_name) a.named++
    if ((r.notes ?? '').includes('[contact checked]')) a.checked++
    byCity.set(r.city, a)
  }
  const now = new Date().toISOString(), to = new Date(Date.now() + 60 * 86_400_000).toISOString()
  await Promise.all([...byCity.values()].map(async a => {
    const { count } = await db.from(LISTED_EVENTS_VIEW).select('id', { count: 'exact', head: true }).eq('venue_city', a.city).gte('start_date', now).lte('start_date', to)
    a.shows = count ?? 0
  }))
  return [...byCity.values()].sort((x, y) => y.shows - x.shows || y.waiting - x.waiting)
}
