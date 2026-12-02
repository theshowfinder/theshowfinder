'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

// A small, dismissible "add us to your home screen" bar for phone visitors on their second visit or later, never in
// the installed app itself (Chris, 2 Dec 2026). Remembers "not now" for 30 days. Storage can fail: then it stays quiet.
const KEY = 'tsf-a2hs'
function shouldShow(): boolean {
  try {
    const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone
    const phone = window.matchMedia('(max-width: 767px) and (pointer: coarse)').matches
    if (standalone || !phone || location.pathname.startsWith('/admin') || location.pathname.startsWith('/add-to-phone')) return false
    const st = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { visits?: number; hideUntil?: number; lastDay?: string }
    const day = new Date().toISOString().slice(0, 10)
    const visits = (st.visits ?? 0) + (st.lastDay === day ? 0 : 1)
    localStorage.setItem(KEY, JSON.stringify({ ...st, visits, lastDay: day }))
    return visits >= 2 && (!st.hideUntil || st.hideUntil < Date.now())
  } catch { return false }
}

export default function AddToPhoneBanner() {
  const [show, setShow] = useState(false)
  useEffect(() => {
    // Decided just after the first paint (phone, visits, not installed), so the server and first render match.
    const id = window.setTimeout(() => { if (shouldShow()) setShow(true) }, 1500)
    return () => window.clearTimeout(id)
  }, [])
  if (!show) return null

  const hide = () => {
    setShow(false)
    try { const st = JSON.parse(localStorage.getItem(KEY) ?? '{}'); localStorage.setItem(KEY, JSON.stringify({ ...st, hideUntil: Date.now() + 30 * 86_400_000 })) } catch { /* ignore */ }
  }
  return (
    <div className="fixed bottom-3 inset-x-3 z-40 rounded-2xl bg-[#1A1A2E] text-white shadow-xl px-4 py-3 flex items-center gap-3">
      <span className="text-2xl" aria-hidden="true">📱</span>
      <Link href="/add-to-phone" className="flex-1 text-sm"><b>Add TheShowFinder to your home screen</b><span className="block text-white/70 text-xs">One tap to on-sales and presales. No download.</span></Link>
      <button type="button" onClick={hide} aria-label="Not now" className="text-white/70 text-xl px-1">×</button>
    </div>
  )
}
