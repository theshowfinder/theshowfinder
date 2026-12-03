'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

// A small, dismissible "add us to your home screen" bar for phone visitors on their second visit or later, never in
// the installed app itself (Chris, 2 Dec 2026). Remembers "not now" for 30 days. Storage can fail: then it stays quiet.
// Tapping it does the job there and then (Chris, 3 Dec 2026: "when you press on mobile it doesn't do anything"):
// Android/Chrome opens the browser's own install prompt; iPhone (no install prompt exists) opens the two steps in
// place, pointing at Safari's Share button. The whole bar is the button, and it sits above a page's sticky
// "Get Tickets" bar instead of underneath it.
const KEY = 'tsf-a2hs'
type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

function shouldShow(): boolean {
  try {
    const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone
    const phone = window.matchMedia('(max-width: 767px) and (pointer: coarse)').matches
    if (standalone || !phone || location.pathname.startsWith('/admin') || location.pathname.startsWith('/add-to-phone') || location.pathname.startsWith('/embed')) return false
    // ?a2hs=1 brings it back on this phone (to try it again after "not now"; Chris, 3 Dec 2026).
    if (new URLSearchParams(location.search).get('a2hs') === '1') { localStorage.removeItem(KEY); return true }
    const st = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { visits?: number; hideUntil?: number; lastDay?: string }
    const day = new Date().toISOString().slice(0, 10)
    const visits = (st.visits ?? 0) + (st.lastDay === day ? 0 : 1)
    localStorage.setItem(KEY, JSON.stringify({ ...st, visits, lastDay: day }))
    return visits >= 2 && (!st.hideUntil || st.hideUntil < Date.now())
  } catch { return false }
}

function remember(days: number) {
  try { const st = JSON.parse(localStorage.getItem(KEY) ?? '{}'); localStorage.setItem(KEY, JSON.stringify({ ...st, hideUntil: Date.now() + days * 86_400_000 })) } catch { /* ignore */ }
}

export default function AddToPhoneBanner() {
  const [show, setShow] = useState(false)
  const [open, setOpen] = useState(false)          // iPhone steps (or the fallback steps) showing
  const [prompt, setPrompt] = useState<PromptEvent | null>(null)
  const [lift, setLift] = useState(0)              // px to sit above a sticky bottom bar (event pages' Get Tickets)
  const [ios, setIos] = useState(false)

  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); setPrompt(e as PromptEvent) }
    window.addEventListener('beforeinstallprompt', onPrompt)
    // Decided just after the first paint (phone, visits, not installed), so the server and first render match.
    const id = window.setTimeout(() => {
      if (!shouldShow()) return
      setIos(/iPhone|iPad|iPod/i.test(navigator.userAgent))
      const bar = document.querySelector<HTMLElement>('[data-sticky-cta]')
      if (bar && getComputedStyle(bar).position === 'fixed') setLift(bar.getBoundingClientRect().height)
      setShow(true)
    }, 1500)
    return () => { window.clearTimeout(id); window.removeEventListener('beforeinstallprompt', onPrompt) }
  }, [])
  if (!show) return null

  const hide = () => { setShow(false); remember(30) }
  const tap = async () => {
    if (prompt) {
      await prompt.prompt()
      const c = await prompt.userChoice
      setPrompt(null)
      if (c.outcome === 'accepted') { setShow(false); remember(3650) }
      return
    }
    setOpen(o => !o)
  }

  return (
    <div className="fixed inset-x-3 z-[60] rounded-2xl bg-[#1A1A2E] text-white shadow-xl" style={{ bottom: 12 + lift }}>
      <div className="flex items-center gap-1">
        <button type="button" onClick={tap} className="flex-1 flex items-center gap-3 text-left px-4 py-3 min-h-[56px]">
          <span className="text-2xl" aria-hidden="true">📱</span>
          <span className="text-sm"><b>Add TheShowFinder to your home screen</b><span className="block text-white/70 text-xs">{prompt ? 'Tap to add. No download.' : 'One tap to on-sales and presales. No download.'}</span></span>
        </button>
        <button type="button" onClick={hide} aria-label="Not now" className="text-white/70 text-2xl px-4 min-h-[56px]">×</button>
      </div>
      {open && (
        <div className="px-4 pb-4 text-sm space-y-2 border-t border-white/10 pt-3">
          {ios ? (
            <>
              <p><b>1.</b> Tap the <b>Share</b> button <span aria-hidden="true">(the square with an arrow ⬆︎)</span> in Safari&rsquo;s bar at the bottom of the screen.</p>
              <p><b>2.</b> Scroll down, tap <b>Add to Home Screen</b>, then <b>Add</b>.</p>
              <p className="text-white/60 text-xs">Using Chrome on iPhone? Tap Share at the top right instead.</p>
            </>
          ) : (
            <>
              <p><b>1.</b> Tap your browser&rsquo;s <b>⋮ menu</b> at the top right.</p>
              <p><b>2.</b> Tap <b>Add to Home screen</b> (or <b>Install app</b>), then <b>Add</b>.</p>
            </>
          )}
          <Link href="/add-to-phone" className="inline-block text-xs underline text-white/70">More help</Link>
        </div>
      )}
    </div>
  )
}
