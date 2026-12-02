// "This weekend in {city}": every Thursday, the shows on Friday to Sunday in a subscriber's city that still have tickets
// (Chris, 2 Dec 2026: email people about events happening that have tickets available). Pure module for node --test.

const SITE = 'https://www.theshowfinder.com'
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface WeekendShow { title: string; slug: string; start: string; venue: string | null; priceFrom: number | null; featured: boolean; image: string | null }

/** Friday 00:00 to Monday 00:00 UK for the weekend after `now` (Thursday's run covers the coming Fri-Sun). */
export function weekendWindow(now: Date): { from: string; to: string; key: string } {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const add = (5 - d.getUTCDay() + 7) % 7
  const fri = new Date(d.getTime() + add * 86_400_000)
  const mon = new Date(fri.getTime() + 3 * 86_400_000)
  return { from: fri.toISOString(), to: mon.toISOString(), key: fri.toISOString().slice(0, 10) }
}

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })
const url = (slug: string) => `${SITE}/events/${slug}?utm_source=weekend&utm_medium=email&utm_campaign=this_weekend`

export function buildWeekendEmail(city: string, shows: WeekendShow[], unsubscribeUrl: string): { subject: string; html: string; text: string } | null {
  if (shows.length < 2) return null
  const list = shows.slice(0, 10)
  const subject = `This weekend in ${city}: ${list[0].title}${shows.length > 1 ? ` + ${shows.length - 1} more with tickets` : ''}`
  const cityUrl = `${SITE}/cities/${encodeURIComponent(city)}?utm_source=weekend&utm_medium=email&utm_campaign=this_weekend`
  const text = [
    `What's on in ${city} this weekend, with tickets still available:`, '',
    ...list.flatMap(s => [`${s.title}`, `${when(s.start)}${s.venue ? `, ${s.venue}` : ''}${s.priceFrom ? ` · from £${s.priceFrom.toFixed(2).replace(/\.00$/, '')}` : ''}`, url(s.slug), '']),
    `Everything on in ${city}: ${cityUrl}`, '',
    `Get TheShowFinder on your phone's home screen: ${SITE}/add-to-phone`,
    `You get this because you signed up for ${city} on TheShowFinder. Unsubscribe: ${unsubscribeUrl}`,
  ].join('\n')
  const rows = list.map(s => `<tr><td style="padding:12px 0;border-bottom:1px solid #e2e8f0">
    <a href="${url(s.slug)}" style="font-size:17px;font-weight:800;color:#1A1A2E;text-decoration:none">${esc(s.title)}</a>${s.featured ? ' <span style="font-size:11px;font-weight:700;color:#E8003D">FEATURED</span>' : ''}
    <div style="font-size:14px;color:#64748b;margin-top:2px">${esc(when(s.start))}${s.venue ? `, ${esc(s.venue)}` : ''}${s.priceFrom ? ` · from £${s.priceFrom.toFixed(2).replace(/\.00$/, '')}` : ''}</div>
    <a href="${url(s.slug)}" style="display:inline-block;margin-top:8px;color:#E8003D;font-weight:700;font-size:14px">Get tickets →</a></td></tr>`).join('')
  const html = `<!doctype html><html><body style="margin:0;background:#F5F5F0;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden">
      <tr><td style="background:#1A1A2E;padding:18px 24px;color:#ffffff;font-size:20px;font-weight:800">TheShow<span style="color:#E8003D">Finder</span></td></tr>
      <tr><td style="padding:24px">
        <p style="margin:0;font-size:22px;font-weight:800;color:#1A1A2E">This weekend in ${esc(city)}</p>
        <p style="margin:4px 0 8px;font-size:15px;color:#475569">Shows with tickets still available.</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
        <a href="${cityUrl}" style="display:inline-block;margin-top:16px;background:#E8003D;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 20px;border-radius:8px">Everything on in ${esc(city)}</a>
        <p style="margin:16px 0 0;font-size:13px"><a href="${SITE}/add-to-phone?utm_source=email&utm_medium=email" style="color:#475569">📱 Add TheShowFinder to your phone&rsquo;s home screen</a></p>
        <p style="margin:12px 0 0;font-size:12px;color:#94a3b8">You get this because you signed up for ${esc(city)} on TheShowFinder. <a href="${esc(unsubscribeUrl)}" style="color:#94a3b8">Unsubscribe</a></p>
      </td></tr>
    </table>
  </td></tr></table></body></html>`
  return { subject, html, text }
}
