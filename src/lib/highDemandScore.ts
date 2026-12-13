// "High demand: tickets on resale" (Chris, 13 Dec 2026): big or new shows that sell out fast, where Gigsberg or
// StubHub has tickets. They pay the best commission, and for a sold-out show they are the only way in.
// Pure (no '@/' imports) so it runs under node --test.
//
// Not used as a signal: resale price above face value. Checked 11 Dec: 640 of 895 priced shows have StubHub's
// cheapest ticket over 1.5x face (Scarlet Rebels £22 face, £140 on StubHub), so it does not mean "sold out".

export interface DemandCandidate {
  title: string
  status: string
  category?: string | null
  source?: string | null
  start_date: string
  onsale_date?: string | null
  capacity?: number | null
  gigsberg_available: boolean
  stubhub: boolean
  gigsberg_highlighted?: boolean | null
  gigsberg_highlight_until?: string | null
}

const PACKAGE = /\b(premium|vip|package|hospitality|upgrade|lounge|parking|experience|meet\s*(&|and)\s*greet|gift\s*card|suite|box\s+seat)\b/i

/** 0 = not shown. Higher = higher on the list. Confirmed sold-out shows always come first. */
export function demandScore(e: DemandCandidate, now = Date.now()): number {
  if (!e.gigsberg_available && !e.stubhub) return 0
  if (!['upcoming', 'on_sale', 'sold_out'].includes(e.status)) return 0
  if (PACKAGE.test(e.title)) return 0
  if (e.category === 'local' || e.source === 'organiser' || /_council$/.test(e.source ?? '')) return 0
  const start = Date.parse(e.start_date)
  if (!Number.isFinite(start) || start < now) return 0

  let score = 0
  if (e.status === 'sold_out') score += 100
  if (e.gigsberg_highlighted && e.gigsberg_highlight_until && Date.parse(e.gigsberg_highlight_until) > now) score += 80
  if (e.gigsberg_available && e.stubhub) score += 25
  const cap = e.capacity ?? 0
  if (cap >= 40000) score += 50        // stadiums: Harry Styles, U2, Sam Fender lead the list
  else if (cap >= 10000) score += 30
  else if (cap >= 4000) score += 20
  const onsale = e.onsale_date ? Date.parse(e.onsale_date) : NaN
  if (Number.isFinite(onsale) && onsale <= now && onsale >= now - 30 * 86_400_000) score += 20
  if (start - now <= 90 * 86_400_000) score += 5

  // Big or new enough to be in demand; confirmed sold out or hand-picked always qualify.
  return e.status === 'sold_out' || score >= 40 ? score : 0
}

/** Label on the card: honest about what we actually know. */
export function demandLabel(e: Pick<DemandCandidate, 'status'>): string {
  return e.status === 'sold_out' ? 'Sold out · resale available' : 'High demand'
}
