// What the three matching routes answer. The run's own record (job_runs) keeps the counts; the lists come after them, so
// that they are what gets shortened.
import { NextResponse } from 'next/server'
import { matchSeller } from '@/lib/sellerJobs'
import type { Seller } from '@/lib/sellerPages'

export async function sellerMatchResponse(seller: Seller, dryRun = false): Promise<Response> {
  try {
    const { problems, lines, links: { samples, ...links }, ...run } = await matchSeller(seller, { deadlineMs: Date.now() + 200_000, dryRun })
    const ok = run.outcome === 'ok'
    return NextResponse.json({ success: ok, reportOnly: run.reportOnly, ...(run.outcome === 'partial' ? { partial: true } : {}), ...(ok ? {} : { error: problems.slice(-3).join('; ') || 'not everything was done' }), finished: new Date().toISOString(), matching: { ...run, links }, problems, samples, ...(lines ? { lines } : {}) })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[seller-match] ${seller} failed:`, message)
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}
