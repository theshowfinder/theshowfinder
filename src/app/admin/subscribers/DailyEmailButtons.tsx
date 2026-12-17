'use client'

// "What would go out today" (nothing is sent) and "Send me today's samples" (three to hello@). Both call the daily job.
import { useState } from 'react'

type Result = { success?: boolean; error?: string; mode?: string; emails?: number; skippedWeekly?: number; skippedEmpty?: number; skippedSent?: number; overview?: string[]; preview?: string; errors?: string[] }

export default function DailyEmailButtons() {
  const [busy, setBusy] = useState<'dry' | 'preview' | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  async function go(dry: boolean) {
    setBusy(dry ? 'dry' : 'preview'); setResult(null)
    try {
      const res = await fetch('/api/cron/daily-update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dry }) })
      setResult(await res.json())
    } catch (err) {
      setResult({ error: String(err) })
    } finally { setBusy(null) }
  }
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => go(true)} disabled={!!busy} className="px-4 py-2 rounded-xl text-sm font-bold bg-slate-900 text-white disabled:opacity-60">{busy === 'dry' ? 'Working it out…' : 'What would go out today'}</button>
        <button type="button" onClick={() => go(false)} disabled={!!busy} className="px-4 py-2 rounded-xl text-sm font-bold bg-white border border-slate-300 text-slate-800 disabled:opacity-60">{busy === 'preview' ? 'Sending…' : "Email me today's samples"}</button>
      </div>
      {result && (
        <div className="mt-4 text-sm bg-slate-50 border border-slate-200 rounded-xl p-4">
          {result.error ? <p className="text-red-600 font-semibold">{result.error}</p> : (
            <>
              <p className="font-semibold text-slate-800">
                {result.preview ? `${result.preview}. ` : ''}{result.emails ?? 0} people would get an email today
                {result.skippedWeekly ? ` · ${result.skippedWeekly} on weekly (Mondays)` : ''}{result.skippedSent ? ` · ${result.skippedSent} already sent today` : ''}{result.skippedEmpty ? ` · ${result.skippedEmpty} with nothing to send` : ''}
              </p>
              {!!result.errors?.length && <ul className="mt-2 space-y-1 text-red-600">{result.errors.map(e => <li key={e}>{e}</li>)}</ul>}
              {!!result.overview?.length && <ul className="mt-2 space-y-1 text-slate-600">{result.overview.map(l => <li key={l}>{l}</li>)}</ul>}
            </>
          )}
        </div>
      )}
    </div>
  )
}
