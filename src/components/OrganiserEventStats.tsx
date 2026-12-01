'use client'

import { useEffect } from 'react'

// Counts a view (once per visit) and clicks out to the organiser's ticket page or website, on organisers' own
// listings only. Feeds the "your event got X views" email. Draws nothing; never blocks the page or the link.
export default function OrganiserEventStats({ eventId }: { eventId: string }) {
  useEffect(() => {
    const send = (k: 'view' | 'click') => {
      try {
        const body = JSON.stringify({ e: eventId, k })
        if (!navigator.sendBeacon?.('/api/event-stats', new Blob([body], { type: 'application/json' }))) {
          fetch('/api/event-stats', { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, keepalive: true }).catch(() => {})
        }
      } catch { /* never mind */ }
    }
    let seen = false
    try { seen = sessionStorage.getItem(`tsf-seen-${eventId}`) === '1'; sessionStorage.setItem(`tsf-seen-${eventId}`, '1') } catch { /* storage blocked */ }
    if (!seen) send('view')
    const onClick = (ev: MouseEvent) => {
      const a = (ev.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a) return
      try {
        const host = new URL(a.href).hostname
        if (!/(^|\.)theshowfinder\.com$/.test(host) && !/google\.|apple\.com|maps\./.test(host)) send('click')
      } catch { /* not a normal link */ }
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [eventId])
  return null
}
