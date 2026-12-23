// Things that must stay true on the site, and how we report them (Chris, 23 Dec 2026: "We need the checks to be
// thorough not just a guess... When we do something we need to make sure it's actually done"). Every rule the facts
// check enforces has a count here (site_invariants(), migration 152). The facts check reads them before and after its
// fixes; whatever is left shows in Admin -> Health, the alert email and the Monday report, with what it means and
// which job should have fixed it. Pure module for node --test.
import type { HealthIssue } from './jobHealth.ts'

export interface InvariantRule { key: string; label: string; fixedBy: string; severity: 'high' | 'medium' }

export const INVARIANTS: InvariantRule[] = [
  { key: 'seller_date_mismatch', label: 'seller listings linked to a show on a different date', fixedBy: 'facts check step 7', severity: 'high' },
  { key: 'time_pairs_pending', label: 'shows with a seller time and a council time not yet turned into doors + start', fixedBy: 'facts check step 6', severity: 'medium' },
  { key: 'merged_in_lists', label: 'folded listings still showing in lists', fixedBy: 'migration 150 (listed_events_with_venue)', severity: 'high' },
  { key: 'listed_duplicates', label: 'shows listed twice (same venue, time and title)', fixedBy: 'facts check step 1', severity: 'high' },
  { key: 'town_venue_with_address', label: 'town-only venues carrying one listing\'s address', fixedBy: 'council importer (townOnlyVenue.ts)', severity: 'high' },
  { key: 'multiday_unfolded', label: 'multi-day events whose days are still on separate pages', fixedBy: 'facts check step 4', severity: 'medium' },
  { key: 'live_but_title_cancelled', label: 'shows whose title says cancelled/postponed but still live', fixedBy: 'facts check step 2', severity: 'high' },
]

export type InvariantCounts = Record<string, number>

export function toCounts(raw: unknown): InvariantCounts {
  if (!raw || typeof raw !== 'object') return {}
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k, Number(v) || 0]))
}

/** Health issues for every rule that is not at 0. */
export function invariantIssues(raw: unknown): HealthIssue[] {
  const c = toCounts(raw)
  return INVARIANTS.filter(r => (c[r.key] ?? 0) > 0).map(r => ({
    key: `invariant:${r.key}`, severity: r.severity,
    message: `Not fixed: ${c[r.key].toLocaleString('en-GB')} ${r.label} (should be 0; ${r.fixedBy}).`,
  }))
}

/** Before/after lines for the facts check's own report: what each rule was, what it is now. */
export function beforeAfterLines(before: unknown, after: unknown): string[] {
  const b = toCounts(before), a = toCounts(after)
  return INVARIANTS.map(r => {
    const was = b[r.key] ?? 0, now = a[r.key] ?? 0
    const state = now === 0 ? 'OK' : now < was ? 'IMPROVED, NOT DONE' : 'NOT FIXED'
    return `${state.padEnd(18)} ${r.label}: ${was} -> ${now}`
  })
}
