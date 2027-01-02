'use client'

import { useState } from 'react'

function SubmitButton({ pending, onClick }: { pending: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={pending} onClick={onClick} className="font-bold text-white px-5 py-2.5 rounded-lg text-sm disabled:opacity-70 disabled:cursor-wait" style={{ backgroundColor: '#0F766E' }}>
      {pending ? 'Matching See Tickets…' : 'Match See Tickets'}
    </button>
  )
}

export default function RunSeeTicketsMatchingButton() {
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')

  async function run() {
    setPending(true)
    setMessage('Comparing every listing…')
    try {
      const response = await fetch('/api/cron/match-see-tickets', { method: 'POST' })
      const data = await response.json()
      if (!response.ok || !data.success) throw new Error(data.error || 'Matching failed')
      const m = data.matching
      if (m.reportOnly) { setMessage(`Report only, nothing saved: ${m.autoMatched} would be linked, ${m.review} for review, ${m.noMatch} with no page`); setPending(false); return }
      window.location.href = `/admin/gigsberg?seeMatchChecked=${m.checked}&seeMatched=${m.autoMatched}&seeReview=${m.review}&seeNoMatch=${m.noMatch}&seeMatchErrors=${m.errors}`
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Matching failed')
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <SubmitButton pending={pending} onClick={run} />
      <span className="text-xs text-slate-400">{message || 'Takes about ten seconds.'}</span>
    </div>
  )
}
