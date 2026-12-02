// The "tickets go on sale soon" email. "Buy tickets" goes straight to the
// seller when we know it (through our /out hop); other links go to our own
// event page, tagged so reminder traffic shows up in analytics.
// Pure module (no '@/' imports) so it runs under `node --test`.

import { formatShareWhen } from './shareText.ts'
import type { DueReminder } from './reminders.ts'
import { emailTicketLink } from './emailTicketLink.ts'

const SITE = 'https://www.theshowfinder.com'

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function reminderEventUrl(slug: string): string {
  return `${SITE}/events/${slug}?utm_source=reminder&utm_medium=email&utm_campaign=onsale_reminder`
}

function where(item: DueReminder): string | null {
  const parts = [item.venueName, item.city].filter((p): p is string => !!p)
  return parts.length ? parts.join(', ') : null
}

export const ADD_TO_PHONE_URL = `${SITE}/add-to-phone?utm_source=email&utm_medium=email`

function artistUrl(slug: string, campaign: string): string {
  return `${SITE}/artists/${slug}?utm_source=reminder&utm_medium=email&utm_campaign=${campaign}`
}

/** "Presale: O2 Priority, Tue 2 Dec 10:00 (before general sale)" when the presale is still ahead of general sale. */
export function presaleLine(i: DueReminder, now = Date.now()): string | null {
  if (!i.presaleISO) return null
  const p = Date.parse(i.presaleISO), g = Date.parse(i.onsaleISO)
  if (Number.isNaN(p) || p <= now || (!Number.isNaN(g) && p >= g)) return null
  return `Presale${i.presaleName ? ` (${i.presaleName})` : ''}: ${formatShareWhen(i.presaleISO) ?? 'soon'}, before general sale. Presales often need a code or sign-up with the artist, venue or ticket seller.`
}

/** "Plus 25 more Wankernomics dates go on sale at the same time" with a link to all of them. */
export function otherDatesLine(i: DueReminder): string | null {
  if (!i.otherDates || !i.artistSlug) return null
  return `Plus ${i.otherDates} more ${i.artistName ?? 'tour'} date${i.otherDates === 1 ? '' : 's'} on sale at the same time: ${artistUrl(i.artistSlug, 'onsale_reminder')}`
}

function buyLine(i: DueReminder): string[] {
  const buy = emailTicketLink(i.ticketsUrl, 'email-reminder')
  return buy ? [`Buy tickets (${buy.seller}): ${buy.href}`] : []
}

// "Buy tickets" straight to the seller when we know it, plus a quieter link to
// our page (which compares every seller). Otherwise one button to our page.
function reminderButtons(i: DueReminder): string {
  const buy = emailTicketLink(i.ticketsUrl, 'email-reminder')
  if (!buy) return `<a href="${reminderEventUrl(i.slug)}" style="display:inline-block;margin-top:10px;background:#E8003D;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:10px 18px;border-radius:8px">See where to buy</a>`
  return `<a href="${esc(buy.href)}" style="display:inline-block;margin-top:10px;background:#E8003D;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:10px 18px;border-radius:8px">Buy tickets</a>
      <a href="${reminderEventUrl(i.slug)}" style="display:inline-block;margin:10px 0 0 12px;color:#475569;font-weight:700;font-size:13px;text-decoration:underline">Compare sellers</a>`
}

export function buildReminderEmail(items: DueReminder[]): { subject: string; html: string; text: string } {
  const first = items[0]
  const subject = items.length === 1
    ? `Tickets for ${first.title} go on sale soon`
    : `${items.length} shows you saved go on sale soon`

  const textLines = [
    items.length === 1 ? 'Tickets go on sale soon for a show you asked about:' : 'Tickets go on sale soon for shows you asked about:',
    '',
    ...items.flatMap(i => [
      i.title,
      `On sale: ${formatShareWhen(i.onsaleISO) ?? 'soon'}`,
      ...(where(i) ? [where(i) as string] : []),
      ...(presaleLine(i) ? [presaleLine(i) as string] : []),
      ...(otherDatesLine(i) ? [otherDatesLine(i) as string] : []),
      ...buyLine(i),
      `Where to buy: ${reminderEventUrl(i.slug)}`,
      '',
    ]),
    'We will email you again the moment tickets go on sale, with the link to buy.',
    `Get TheShowFinder on your phone's home screen: ${ADD_TO_PHONE_URL}`,
    'You are getting this because you asked us to remind you about these shows.',
    'TheShowFinder, theshowfinder.com',
  ]

  const rows = items.map(i => `
    <tr><td style="padding:16px 0;border-bottom:1px solid #e2e8f0">
      <div style="font-size:18px;font-weight:800;color:#1A1A2E">${esc(i.title)}</div>
      <div style="font-size:15px;color:#E8003D;font-weight:700;margin-top:4px">On sale ${esc(formatShareWhen(i.onsaleISO) ?? 'soon')}</div>
      ${where(i) ? `<div style="font-size:14px;color:#64748b;margin-top:2px">${esc(where(i) as string)}</div>` : ''}
      ${presaleLine(i) ? `<div style="font-size:14px;color:#1A1A2E;margin-top:8px;background:#FFF7E6;border-radius:8px;padding:8px 10px"><b>Presale:</b> ${esc((presaleLine(i) as string).replace(/^Presale[^:]*: /, ''))}</div>` : ''}
      ${i.otherDates && i.artistSlug ? `<div style="font-size:14px;margin-top:8px"><a href="${artistUrl(i.artistSlug, 'onsale_reminder')}" style="color:#E8003D;font-weight:700">+ ${i.otherDates} more ${esc(i.artistName ?? 'tour')} date${i.otherDates === 1 ? '' : 's'} on sale at the same time</a></div>` : ''}
      ${reminderButtons(i)}
    </td></tr>`).join('')

  const html = `<!doctype html><html><body style="margin:0;background:#F5F5F0;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden">
      <tr><td style="background:#1A1A2E;padding:18px 24px;color:#ffffff;font-size:20px;font-weight:800">TheShow<span style="color:#E8003D">Finder</span></td></tr>
      <tr><td style="padding:24px">
        <p style="margin:0 0 4px;font-size:16px;color:#1A1A2E">${items.length === 1 ? 'Tickets go on sale soon for a show you asked about:' : 'Tickets go on sale soon for shows you asked about:'}</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
        <p style="margin:18px 0 0;font-size:14px;color:#1A1A2E">We&rsquo;ll email you again <b>the moment tickets go on sale</b>, with the link to buy.</p>
        <p style="margin:12px 0 0;font-size:13px"><a href="${ADD_TO_PHONE_URL}" style="color:#475569">📱 Add TheShowFinder to your phone&rsquo;s home screen</a></p>
        <p style="margin:16px 0 0;font-size:12px;color:#94a3b8;line-height:1.5">You are getting this because you asked us to remind you about these shows.</p>
      </td></tr>
    </table>
  </td></tr></table></body></html>`

  return { subject, html, text: textLines.join('\n') }
}
