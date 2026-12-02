'use client'

import { useEffect, useState } from 'react'

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

// Android / Chrome: a one-tap "Install" when the browser offers it. Renders nothing elsewhere (iPhone uses Share).
export default function InstallButton() {
  const [evt, setEvt] = useState<PromptEvent | null>(null)
  const [done, setDone] = useState(false)
  useEffect(() => {
    const on = (e: Event) => { e.preventDefault(); setEvt(e as PromptEvent) }
    window.addEventListener('beforeinstallprompt', on)
    return () => window.removeEventListener('beforeinstallprompt', on)
  }, [])
  if (done) return <p className="font-bold text-green-700">Added ✓ Look for TheShowFinder on your home screen.</p>
  if (!evt) return null
  return (
    <button type="button" onClick={async () => { await evt.prompt(); const c = await evt.userChoice; if (c.outcome === 'accepted') setDone(true) }}
      className="min-h-[52px] px-6 rounded-xl text-white text-lg font-extrabold" style={{ backgroundColor: '#E8003D' }}>Add to my home screen</button>
  )
}
