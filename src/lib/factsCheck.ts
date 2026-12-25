// Facts check (Chris, 18 Dec 2026: "The site should always be factual ... clean, useful, relevant, up to date. We
// should also always be monitoring"). Turns the counts from health_accuracy() (migration 149) into health issues for
// the admin health panel and the alert email (07:10 / 13:10 / 19:10 UTC). The nightly facts-check job fixes what is
// certain; these issues flag what is left. Pure module for node --test.
import type { HealthIssue } from './jobHealth.ts'

export interface AccuracyCounts {
  morning_gigs: number
  title_says_cancelled: number
  no_ticket_link: number
  stale_price: number
  stale_resale: number
  duplicate_listings: number
  dead_headline_stories: number
  broken_out_links: number
}

const n = (x: unknown) => Number(x) || 0

export function accuracyIssues(raw: Partial<Record<keyof AccuracyCounts, unknown>> | null): HealthIssue[] {
  if (!raw) return []
  const c = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, n(v)])) as unknown as AccuracyCounts
  const out: HealthIssue[] = []
  const add = (key: string, severity: 'high' | 'medium', count: number, min: number, text: string) => {
    if (count >= min) out.push({ key: `facts:${key}`, severity, message: `Facts check: ${count.toLocaleString('en-GB')} ${text}` })
  }
  add('morning_gigs', 'high', c.morning_gigs, 1, 'gigs, comedy or theatre shows listed as starting 06:00-08:59 (probably pm typed as am).')
  add('title_says_cancelled', 'high', c.title_says_cancelled, 1, 'live listings whose title says cancelled or postponed.')
  add('broken_out_links', 'high', c.broken_out_links, 1, 'ticket button clicks in the last day went to a link our checker refused (a dead button).')
  add('duplicate_listings', 'medium', c.duplicate_listings, 1, 'shows listed twice (same venue, same title, same time).')
  add('dead_headline_stories', 'medium', c.dead_headline_stories, 1, 'headline news stories whose shows are all past, cancelled or gone.')
  add('no_ticket_link', 'medium', c.no_ticket_link, 25, 'shows in the next 60 days with no seller link at all (pages a seller dropped, which lead with resale searches on purpose, are not counted).')
  add('stale_price', 'medium', c.stale_price, 25, 'prices shown that were last checked over 14 days ago.')
  add('stale_resale', 'medium', c.stale_resale, 25, 'Gigsberg "tickets listed now" badges not re-checked in 3 days.')
  return out
}

/** Which listing to keep when the same show is listed twice: the one with the most ticket sellers, then Ticketmaster's,
 *  then the oldest. */
export interface DupRow { id: string; source: string | null; created_at: string; sellers: number }
export function pickKeeper(rows: DupRow[]): DupRow {
  return [...rows].sort((a, b) => b.sellers - a.sellers || Number(a.source !== null) - Number(b.source !== null) || a.created_at.localeCompare(b.created_at))[0]
}
