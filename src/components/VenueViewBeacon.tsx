'use client'

import { useEffect } from 'react'

// Counts one visitor for the venue of this show page (eventId) or venue page (venueId), once per page a browser
// session, for the outreach numbers ("1,200 people looked at shows at this venue this month"). Draws nothing.
export default function VenueViewBeacon({ eventId, venueId }: { eventId?: string; venueId?: string }) {
  useEffect(() => {
    const id = eventId ?? venueId
    if (!id) return
    try {
      const key = `tsf-vv-${id}`
      if (sessionStorage.getItem(key) === '1') return
      sessionStorage.setItem(key, '1')
    } catch { /* storage blocked: count anyway */ }
    try {
      const body = JSON.stringify(eventId ? { e: eventId, k: 'venue' } : { v: venueId, k: 'venue' })
      if (!navigator.sendBeacon?.('/api/event-stats', new Blob([body], { type: 'application/json' }))) {
        fetch('/api/event-stats', { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, keepalive: true }).catch(() => {})
      }
    } catch { /* never mind */ }
  }, [eventId, venueId])
  return null
}
