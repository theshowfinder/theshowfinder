// "On sale now" and "Presale open now" emails, sent at the moment tickets are released to people who asked for a
// reminder (Chris, 2 Dec 2026: the morning reminder is easy to forget by 10am; this is when people buy).
// One email per address, grouping every show going on sale for them in that window. Pure module for node --test.

import { formatShareWhen } from './shareText.ts'
import { emailTicketLink } from './emailTicketLink.ts'

const SITE = 'https://www.theshowfinder.com'

export type NowKind = 'onsale' | 'presale'

export interface NowItem {
  reminderId: string
  email: string
  kind: NowKind
  title: string
  slug: string
  venueName: string | null
  city: string | null
  ticketsUrl: string | null
  presaleName?: string | null
  onsaleISO?: string | null      // general sale, mentioned in presale emails
  artistName?: string | null
  artistSlug?: string | null
  otherDates?: number
  /** Shows covered for an act/venue follower (recorded so each is sent once). */
  followEventIds?: string[]
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const eventUrl = (slug: string, kind: NowKind) => `${SITE}/events/${slug}?utm_source=reminder&utm_medium=email&utm_campaign=${kind === 'presale' ? 'presale_now' : 'onsale_now'}`
const where = (i: NowItem) => [i.venueName, i.city].filter(Boolean).join(', ') || null

/** Is this time inside the "send now" window: released in the last `lookbackMin` minutes (so a late run still sends). */
export function releasedJustNow(iso: string | null | undefined, now: number, lookbackMin = 180): boolean {
  if (!iso) return false
  const t = Date.parse(iso)
  return !Number.isNaN(t) && t <= now && now - t <= lookbackMin * 60_000
}

export function groupNowByEmail(items: NowItem[]): Array<{ email: string; items: NowItem[] }> {
  const m = new Map<string, NowItem[]>()
  for (const i of items) {
    const k = i.email.trim().toLowerCase()
    m.set(k, [...(m.get(k) ?? []), i])
  }
  return [...m.entries()].map(([email, list]) => ({ email, items: list }))
}

export function buildNowEmail(items: NowItem[]): { subject: string; html: string; text: string } {
  const first = items[0]
  const allPresale = items.every(i => i.kind === 'presale')
  const subject = items.length === 1
    ? (first.kind === 'presale' ? `Presale open now: ${first.title}` : `On sale now: ${first.title}`)
    : (allPresale ? `${items.length} presales open now` : `${items.length} shows you asked about are on sale now`)
  const intro = allPresale ? 'The presale you asked about is open now:' : 'Tickets you asked about are on sale now. Popular shows go fast:'

  const textRows: string[] = []
  const htmlRows: string[] = []
  for (const i of items) {
    const buy = emailTicketLink(i.ticketsUrl, i.kind === 'presale' ? 'email-presale' : 'email-onsale')
    const href = buy?.href ?? eventUrl(i.slug, i.kind)
    const label = i.kind === 'presale' ? `Presale open now${i.presaleName ? ` (${i.presaleName})` : ''}` : 'On sale now'
    const presaleNote = i.kind === 'presale'
      ? `Presales often need a code or sign-up with the artist, venue or ticket seller.${i.onsaleISO ? ` General sale: ${formatShareWhen(i.onsaleISO) ?? 'soon'}.` : ''}`
      : null
    const more = i.otherDates && i.artistSlug ? `Plus ${i.otherDates} more ${i.artistName ?? 'tour'} date${i.otherDates === 1 ? '' : 's'}: ${SITE}/artists/${i.artistSlug}?utm_source=reminder&utm_medium=email&utm_campaign=onsale_now` : null
    textRows.push(i.title, label, ...(where(i) ? [where(i)!] : []), ...(presaleNote ? [presaleNote] : []), `${buy ? `Buy tickets (${buy.seller})` : 'Where to buy'}: ${href}`, ...(more ? [more] : []), '')
    htmlRows.push(`<tr><td style="padding:16px 0;border-bottom:1px solid #e2e8f0">
      <div style="font-size:18px;font-weight:800;color:#1A1A2E">${esc(i.title)}</div>
      <div style="font-size:15px;color:#E8003D;font-weight:700;margin-top:4px">${esc(label)}</div>
      ${where(i) ? `<div style="font-size:14px;color:#64748b;margin-top:2px">${esc(where(i)!)}</div>` : ''}
      ${presaleNote ? `<div style="font-size:13px;color:#1A1A2E;margin-top:8px;background:#FFF7E6;border-radius:8px;padding:8px 10px">${esc(presaleNote)}</div>` : ''}
      <a href="${esc(href)}" style="display:inline-block;margin-top:10px;background:#E8003D;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 20px;border-radius:8px">${buy ? 'Buy tickets now' : 'Get tickets now'}</a>
      ${more ? `<div style="font-size:14px;margin-top:10px"><a href="${SITE}/artists/${i.artistSlug}?utm_source=reminder&utm_medium=email&utm_campaign=onsale_now" style="color:#E8003D;font-weight:700">+ ${i.otherDates} more ${esc(i.artistName ?? 'tour')} date${i.otherDates === 1 ? '' : 's'}</a></div>` : ''}
    </td></tr>`)
  }
  const footer = 'You asked us to tell you when these went on sale. We will tell you about new dates from these artists too; unsubscribe from any email.'
  const text = [intro, '', ...textRows, `Get TheShowFinder on your phone's home screen: ${SITE}/add-to-phone`, footer, 'TheShowFinder, theshowfinder.com'].join('\n')
  const html = `<!doctype html><html><body style="margin:0;background:#F5F5F0;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden">
      <tr><td style="background:#1A1A2E;padding:18px 24px;color:#ffffff;font-size:20px;font-weight:800">TheShow<span style="color:#E8003D">Finder</span></td></tr>
      <tr><td style="padding:24px">
        <p style="margin:0 0 4px;font-size:16px;color:#1A1A2E;font-weight:700">${esc(intro)}</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${htmlRows.join('')}</table>
        <p style="margin:16px 0 0;font-size:13px"><a href="${SITE}/add-to-phone?utm_source=email&utm_medium=email" style="color:#475569">📱 Add TheShowFinder to your phone&rsquo;s home screen</a></p>
        <p style="margin:12px 0 0;font-size:12px;color:#94a3b8;line-height:1.5">${esc(footer)}</p>
      </td></tr>
    </table>
  </td></tr></table></body></html>`
  return { subject, html, text }
}
