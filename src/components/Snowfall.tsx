'use client'

// Light snow over the whole site during the festive season (Chris, 16 Dec 2026). One canvas, no images, behind nothing:
// clicks go straight through it (pointer-events: none). Off for people who ask for reduced motion, paused when the tab
// is hidden, and switched off by date on the visitor's side too, so a cached page from December never snows in January.
import { useEffect, useRef } from 'react'
import { isFestiveSeason } from '@/lib/festive'

type Flake = { x: number; y: number; r: number; speed: number; drift: number; phase: number; alpha: number }

export default function Snowfall() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!isFestiveSeason()) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    let w = 0, h = 0, raf = 0, last = 0
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const flakes: Flake[] = []
    const make = (top: boolean): Flake => ({
      x: Math.random() * w, y: top ? -10 : Math.random() * h,
      r: 1 + Math.random() * 2.6, speed: 20 + Math.random() * 45, drift: 8 + Math.random() * 18,
      phase: Math.random() * Math.PI * 2, alpha: 0.45 + Math.random() * 0.45,
    })
    const resize = () => {
      w = window.innerWidth; h = window.innerHeight
      canvas.width = w * dpr; canvas.height = h * dpr
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const target = w < 640 ? 35 : 80
      while (flakes.length < target) flakes.push(make(false))
      flakes.length = target
    }
    const frame = (t: number) => {
      const dt = last ? Math.min((t - last) / 1000, 0.05) : 0
      last = t
      ctx.clearRect(0, 0, w, h)
      for (const f of flakes) {
        f.y += f.speed * dt
        f.phase += dt
        const x = f.x + Math.sin(f.phase) * f.drift
        if (f.y > h + 10) Object.assign(f, make(true))
        ctx.beginPath()
        ctx.arc(x, f.y, f.r, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(255,255,255,${f.alpha})`
        ctx.shadowColor = 'rgba(80,100,135,0.6)'
        ctx.shadowBlur = 3
        ctx.fill()
      }
      raf = requestAnimationFrame(frame)
    }
    const onVisibility = () => {
      cancelAnimationFrame(raf)
      last = 0
      if (!document.hidden) raf = requestAnimationFrame(frame)
    }
    resize()
    canvas.style.display = 'block'
    raf = requestAnimationFrame(frame)
    window.addEventListener('resize', resize)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-40"
      style={{ display: 'none' }}
    />
  )
}
