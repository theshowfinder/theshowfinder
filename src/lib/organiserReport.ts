// The day after an organiser's event: "your event got X views" (Chris, 1 Dec 2026), so they come back and list the
// next one. One email per organiser per day, covering every listing of theirs that has just happened.
// Pure module (no '@/' imports) for node --test.

export interface ReportEvent { title: string; slug: string; views: number; clicks: number; tickets: number; checkedIn: number; featured: boolean }

const n = (x: number, one: string, many = `${one}s`) => `${x.toLocaleString('en-GB')} ${x === 1 ? one : many}`

export function buildOrganiserReport(o: { name: string | null; promoter: boolean; site: string }, events: ReportEvent[]): { subject: string; text: string } | null {
  if (!events.length) return null
  const views = events.reduce((s, e) => s + e.views, 0)
  const first = events[0]
  const subject = events.length === 1
    ? `${first.title}: ${n(views, 'person', 'people')} looked at it on TheShowFinder`
    : `Your ${events.length} events: ${n(views, 'view')} on TheShowFinder`
  const lines = [`Hi ${o.name?.trim() || 'there'},`, '', events.length === 1 ? 'Here’s how your event did on TheShowFinder:' : 'Here’s how your events did on TheShowFinder:', '']
  for (const e of events) {
    const bits = [n(e.views, 'view')]
    if (e.clicks) bits.push(`${n(e.clicks, 'click')} through to your tickets or website`)
    if (e.tickets) bits.push(`${n(e.tickets, 'ticket')} through us${e.checkedIn ? ` (${e.checkedIn} scanned at the door)` : ''}`)
    lines.push(`- ${e.title}${e.featured ? ' (featured)' : ''}: ${bits.join(', ')}`)
  }
  lines.push('', 'Got another one coming up? List it in about two minutes (or paste the link from wherever you sell tickets and it fills itself in):', `${o.site}/list-your-event`)
  if (!o.promoter) lines.push('', `Run regular nights? The Promoter plan features every event you list, plus your own promoter page, for £19.95 a month: ${o.site}/list-your-event`)
  lines.push('', 'Any questions or ideas, just reply.', '', 'Chris, TheShowFinder')
  return { subject, text: lines.join('\n') }
}
