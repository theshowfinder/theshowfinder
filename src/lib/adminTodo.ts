import { createAdminClient } from '@/lib/supabase/admin'
import { ukToday } from '@/lib/ukTime'
import { buildTodo, type TodoCounts, type TodoItem } from '@/lib/adminTodoItems'

// Reads everything that may need Chris and turns it into the ordered to-do list (src/lib/adminTodoItems.ts).
// Each count fails soft: a missing table or a slow query reads as 0 rather than breaking the admin home or the email.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any
const count = async (q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> => { try { const r = await q; return r.count ?? 0 } catch { return 0 } }
const head = { count: 'exact' as const, head: true }

export async function loadTodo(site = ''): Promise<TodoItem[]> {
  const db = createAdminClient() as Loose
  const now = Date.now()
  const today = ukToday()
  const weekAhead = new Date(now + 7 * 86_400_000).toISOString()
  const [
    listingsWaiting, soonRows, advertiserApplications, clickerRows, outreachReplies, organiserReplies, promotersOpenedLink,
    newsToReview, socialReady, mergeReviews, stReview, gbCheck, listingChecks, runsRes, businessesToReview,
  ] = await Promise.all([
    count(db.from('event_submissions').select('id', head).eq('status', 'pending').gte('start_date', new Date(now).toISOString())),
    db.from('event_submissions').select('title, start_date').eq('status', 'pending').gte('start_date', new Date(now).toISOString()).lte('start_date', weekAhead).order('start_date').limit(10).then((r: Loose) => r.data ?? [], () => []),
    count(db.from('advertiser_applications').select('id', head).eq('status', 'new')),
    db.from('outreach_prospects').select('notes').not('clicked_at', 'is', null).in('status', ['sent', 'followed_up', 'no_response']).limit(500).then((r: Loose) => r.data ?? [], () => []),
    count(db.from('outreach_prospects').select('id', head).eq('status', 'replied')),
    count(db.from('organiser_prospects').select('id', head).eq('status', 'replied')),
    count(db.from('organiser_prospects').select('id', head).not('clicked_at', 'is', null).in('status', ['approved', 'contacted', 'followed_up'])),
    count(db.from('news_candidates').select('id', head).eq('review_status', 'pending')),
    count(db.from('social_packs').select('id', head).in('status', ['ready_for_review', 'approved'])),
    count(db.from('event_merge_reviews').select('id', head).eq('status', 'open')),
    count(db.from('see_tickets_catalogue_events').select('id', head).is('gone_at', null).gte('event_date', today).is('matched_event_id', null).eq('match_status', 'review')),
    count(db.from('gigsberg_catalogue_events').select('id', head).is('gone_at', null).gte('event_date', today).is('matched_event_id', null).or('match_status.eq.review,and(match_status.eq.no_match,inventory_status.eq.available)')),
    count(db.from('listing_quality_issues').select('id', head).eq('status', 'open')),
    db.from('job_runs').select('job, status, error, started_at').gte('started_at', new Date(now - 26 * 3_600_000).toISOString()).order('started_at', { ascending: false }).limit(800).then((r: Loose) => r.data ?? [], () => []),
    count(db.from('outreach_prospects').select('id', head).eq('status', 'to_check')),
  ])
  // A job counts as failed only if its most recent run failed (a later good run means it recovered).
  const latest = new Map<string, { job: string; status: string; error: string | null }>()
  for (const r of runsRes as Array<{ job: string; status: string; error: string | null }>) if (!latest.has(r.job)) latest.set(r.job, r)
  // Gigsberg: a "complete" lap means every place fetched without a failure. None for 2 days = shows are being missed
  // (11 Dec 2026: big cities failed every lap for weeks without anyone seeing it).
  const failedJobs = [...latest.values()].filter(r => r.status === 'error').map(r => ({ job: r.job, error: r.error }))
  try {
    const { data: gb } = await db.from('gigsberg_sweep_state').select('completed_cycle_started_at').eq('id', 1).maybeSingle()
    const last = gb?.completed_cycle_started_at ? Date.parse(gb.completed_cycle_started_at) : 0
    if (now - last > 2 * 86_400_000) failedJobs.push({ job: 'sync-gigsberg-sweep', error: `No complete Gigsberg lap since ${last ? new Date(last).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'ever'}: some cities keep failing, so new Gigsberg shows are being missed` })
  } catch { /* fail soft */ }
  const counts: TodoCounts = {
    listingsWaiting,
    listingsSoon: (soonRows as Array<{ title: string; start_date: string }>).map(r => ({ title: r.title, date: new Date(r.start_date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/London' }) })),
    advertiserApplications,
    businessesClickedNoSignup: (clickerRows as Array<{ notes: string | null }>).filter(r => !/\[personal follow-up/.test(r.notes ?? '')).length,
    outreachReplies, organiserReplies, promotersOpenedLink, newsToReview, socialReady,
    decisions: mergeReviews + stReview + gbCheck,
    listingChecks,
    failedJobs,
    businessesToReview,
  }
  return buildTodo(counts, site)
}
