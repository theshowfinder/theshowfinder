'use client'

// Pick a day, see that day's performances (Chris, 14 Dec 2026: long runs such as SIX had a list people had to scroll
// "for ages"). Days are worked out on the server in London time and passed in as YYYY-MM-DD, so the calendar is the
// same for every visitor whatever their own time zone.
import Link from 'next/link'
import { useMemo, useState } from 'react'

export interface CalendarPerformance {
  id: string
  slug: string
  day: string          // YYYY-MM-DD, London
  time: string         // HH:MM, London ('' when unknown)
  price: string | null // "from £37.26"
  soldOut: boolean
  where?: string | null  // venue, when the run is not all at one venue
  current?: boolean      // the page the visitor is on
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const monthKey = (day: string) => day.slice(0, 7)
const monthLabel = (key: string) => new Date(`${key}-01T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })

export default function PerformanceCalendar({ performances, accent = '#E8003D', initialDay }: { performances: CalendarPerformance[]; accent?: string; initialDay?: string }) {
  const byDay = useMemo(() => {
    const m = new Map<string, CalendarPerformance[]>()
    for (const p of performances) m.set(p.day, [...(m.get(p.day) ?? []), p])
    for (const list of m.values()) list.sort((a, b) => a.time.localeCompare(b.time))
    return m
  }, [performances])
  const months = useMemo(() => [...new Set(performances.map(p => monthKey(p.day)))].sort(), [performances])
  const firstDay = (initialDay && performances.some(p => p.day === initialDay) ? initialDay : performances.map(p => p.day).sort()[0]) ?? ''
  const [month, setMonth] = useState(monthKey(firstDay))
  const [selected, setSelected] = useState(firstDay)
  if (!performances.length) return null

  const mi = months.indexOf(month)
  const [y, m] = month.split('-').map(Number)
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7   // Monday first
  const cells: Array<string | null> = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)]
  const chosen = byDay.get(selected) ?? []

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,420px)_1fr]">
      <div className="bg-white rounded-2xl border border-slate-200 p-4">
        <div className="flex items-center justify-between mb-3">
          <button type="button" onClick={() => mi > 0 && setMonth(months[mi - 1])} disabled={mi <= 0}
            className="w-9 h-9 rounded-full text-lg font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-25" aria-label="Previous month">‹</button>
          <p className="font-extrabold text-slate-900">{monthLabel(month)}</p>
          <button type="button" onClick={() => mi < months.length - 1 && setMonth(months[mi + 1])} disabled={mi >= months.length - 1}
            className="w-9 h-9 rounded-full text-lg font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-25" aria-label="Next month">›</button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center">
          {WEEKDAYS.map(d => <span key={d} className="text-[11px] font-bold uppercase text-slate-400 py-1">{d}</span>)}
          {cells.map((day, i) => {
            if (!day) return <span key={`x${i}`} />
            const list = byDay.get(day)
            const isSel = day === selected
            const allOut = !!list && list.every(p => p.soldOut)
            return list ? (
              <button key={day} type="button" onClick={() => setSelected(day)} aria-pressed={isSel}
                aria-label={`${dayLabel(day)}: ${list.length} performance${list.length === 1 ? '' : 's'}`}
                className={`aspect-square rounded-xl text-sm font-bold flex flex-col items-center justify-center transition-colors ${isSel ? 'text-white' : allOut ? 'bg-slate-100 text-slate-400' : 'bg-rose-50 text-slate-900 hover:bg-rose-100'}`}
                style={isSel ? { backgroundColor: accent } : undefined}>
                {Number(day.slice(8))}
                <span className={`mt-0.5 h-1 w-1 rounded-full ${isSel ? 'bg-white' : ''}`} style={isSel ? undefined : { backgroundColor: allOut ? '#cbd5e1' : accent }} />
              </button>
            ) : (
              <span key={day} className="aspect-square flex items-center justify-center text-sm text-slate-300">{Number(day.slice(8))}</span>
            )
          })}
        </div>
        <p className="mt-3 text-xs text-slate-500">Highlighted days have performances. {months.length > 1 ? `${months.length} months of dates.` : ''}</p>
      </div>

      <div>
        <h3 className="text-lg font-extrabold text-slate-900 mb-3">{selected ? dayLabel(selected) : 'Pick a date'}</h3>
        {chosen.length === 0 ? <p className="text-sm text-slate-500">No performances that day.</p> : (
          <ul className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
            {chosen.map(p => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="font-extrabold text-slate-900">{p.time || 'Time to be confirmed'}{p.current ? <span className="ml-2 text-xs font-bold text-slate-500">(this page)</span> : null}</p>
                  {(p.where || p.price) && <p className="text-xs text-slate-500">{[p.where, p.price].filter(Boolean).join(' · ')}</p>}
                </div>
                {p.current
                  ? <a href="#tickets" className="text-sm font-bold text-white px-5 py-2.5 rounded-lg hover:opacity-90" style={{ backgroundColor: accent }}>Tickets ↓</a>
                  : p.soldOut
                  ? <span className="text-xs font-bold px-3 py-2 rounded-lg bg-slate-200 text-slate-500">Sold out</span>
                  : <Link href={`/events/${p.slug}`} className="text-sm font-bold text-white px-5 py-2.5 rounded-lg hover:opacity-90" style={{ backgroundColor: accent }}>Get tickets</Link>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
