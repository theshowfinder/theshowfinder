// "Your daily update": the one email a subscriber gets each morning (Chris, 11 Dec 2026: "at least one email a day",
// relevant to them, and admin shows what was sent). It replaces the separate on-sale, follow, news, weekend and
// weekly emails, which each decided on their own and could send one person several emails a day or a whole 36-date
// tour. Order of what matters: tickets going on sale today, new dates from acts they follow (their city first, three
// at most), news about their acts, then picks near them so it is never empty. Pure module (no '@/' imports).

import { formatShareWhen } from './shareText.ts'
import { emailTicketLink } from './emailTicketLink.ts'

const SITE = 'https://www.theshowfinder.com'
const TZ = 'Europe/London'

export const DATES_PER_ACT = 3
export const MAX_ACTS = 4
export const MAX_SALES = 5
export const MAX_NEWS = 2
export const MAX_PICKS = 3

export interface DailyShow {
  id: string
  slug: string
  title: string
  startISO: string
  venueName: string | null
  city: string | null
  ticketsUrl?: string | null
  imageUrl?: string | null
  /** Replaces the date · venue line (Monday on-sale round-up: "On sale Fri 10:00 · 12 UK dates"). */
  line?: string | null
  /** Link to this page instead of the event (an artist's page for a whole tour). */
  path?: string | null
}

export interface DailySale {
  eventId: string
  slug: string
  title: string
  kind: 'onsale' | 'presale'
  atISO: string
  presaleName?: string | null
  venueName: string | null
  city: string | null
  ticketsUrl?: string | null
  /** Other dates of the same act going on sale in this window, not listed one by one. */
  more: number
  artistName?: string | null
  artistSlug?: string | null
}

export interface DailyActDates {
  kind: 'artist' | 'venue'
  name: string
  slug: string
  shows: DailyShow[]
  more: number
}

export interface DailyNews {
  id: string
  slug: string
  headline: string
  label?: string | null
}

export interface DailyContent {
  email: string
  city: string | null
  sales: DailySale[]
  newDates: DailyActDates[]
  news: DailyNews[]
  picks: DailyShow[]
  picksTitle: string
  /** Mondays: the week's big on-sales. */
  onSaleWeek: DailyShow[]
  weekly: boolean
}

/** London calendar day, YYYY-MM-DD. */
export function ukDayKey(at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}

export function isUkMonday(at: Date = new Date()): boolean {
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short' }).format(at) === 'Mon'
}

/** "today at 10:00", "tomorrow at 09:00", "now" (already started), or a date. */
export function saleWhen(atISO: string, now: Date = new Date()): string {
  const at = new Date(atISO)
  if (at.getTime() <= now.getTime()) return 'now'
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(at)
  const day = ukDayKey(at)
  if (day === ukDayKey(now)) return `today at ${hm}`
  if (day === ukDayKey(new Date(now.getTime() + 86_400_000))) return `tomorrow at ${hm}`
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(at)
  return `${date} at ${hm}`
}

/** Same city first, then soonest; keep `max` and count the rest. */
export function nearFirst<T extends { city: string | null; startISO: string }>(shows: T[], city: string | null, max = DATES_PER_ACT): { shows: T[]; more: number } {
  const c = city?.trim().toLowerCase() || null
  const near = (s: T) => (c && s.city?.trim().toLowerCase() === c ? 0 : 1)
  const sorted = [...shows].sort((a, b) => near(a) - near(b) || a.startISO.localeCompare(b.startISO))
  return { shows: sorted.slice(0, max), more: Math.max(0, sorted.length - max) }
}

export function hasPersonalContent(c: DailyContent): boolean {
  return c.sales.length > 0 || c.newDates.length > 0 || c.news.length > 0
}

/** Thursday in the UK: the second "what's on near you" day of the week (Monday is the first). */
export function isUkThursday(at: Date = new Date()): boolean {
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short' }).format(at) === 'Thu'
}

/**
 * Whether today's email is worth sending (Chris, 21 Dec 2026: relevant information, not noise; six people unsubscribed
 * in the first ten days of the daily email). Anything personal (their acts on sale, new dates, news about what they
 * follow) goes any day. "What's on near you" picks on their own only go on Mondays and Thursdays.
 */
export function worthSending(c: DailyContent, at: Date = new Date()): boolean {
  if (hasPersonalContent(c) || c.onSaleWeek.length > 0) return true
  return c.picks.length > 0 && (isUkMonday(at) || isUkThursday(at))
}

export function hasAnyContent(c: DailyContent): boolean {
  return hasPersonalContent(c) || c.picks.length > 0 || c.onSaleWeek.length > 0
}

function cut(s: string, n = 48): string {
  return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s
}

export function dailySubject(c: DailyContent, now: Date = new Date()): string {
  if (c.sales.length) {
    const s = c.sales[0]
    const lead = `${s.kind === 'presale' ? 'Presale' : 'On sale'} ${saleWhen(s.atISO, now)}: ${cut(s.artistName ?? s.title, 40)}`
    return c.sales.length > 1 ? `${lead} + ${c.sales.length - 1} more` : lead
  }
  if (c.newDates.length) {
    const names = c.newDates.map(a => a.name)
    return `New dates: ${cut(names[0], 40)}${names.length > 1 ? ` + ${names.length - 1} more you follow` : ''}`
  }
  if (c.news.length) return cut(c.news[0].headline, 70)
  const titles = [...c.onSaleWeek, ...c.picks].map(p => p.title)
  if (titles.length) return `${c.weekly || c.onSaleWeek.length ? 'Your week' : c.city ? `This week in ${c.city}` : 'This week'}: ${cut(titles[0], 36)}${titles.length > 1 ? ' & more' : ''}`
  return 'Your TheShowFinder update'
}

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const utm = (campaign: string) => `utm_source=daily&utm_medium=email&utm_campaign=${campaign}`
export const eventUrl = (slug: string, campaign = 'daily') => `${SITE}/events/${slug}?${utm(campaign)}`
const pageUrl = (path: string, campaign = 'daily') => `${SITE}${path}?${utm(campaign)}`

function where(venueName: string | null, city: string | null): string {
  return [venueName, city].filter((p): p is string => !!p).join(', ')
}

function buttons(slug: string, ticketsUrl: string | null | undefined, campaign: string): string {
  const buy = emailTicketLink(ticketsUrl, 'email-daily')
  const btn = (href: string, label: string) => `<a href="${esc(href)}" style="display:inline-block;margin-top:8px;background:#E8003D;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;padding:8px 14px;border-radius:8px">${label}</a>`
  if (!buy) return btn(eventUrl(slug, campaign), 'Find tickets')
  return `${btn(buy.href, 'Buy tickets')}<a href="${eventUrl(slug, campaign)}" style="display:inline-block;margin:8px 0 0 12px;color:#475569;font-weight:700;font-size:13px;text-decoration:underline">All ticket options</a>`
}

function section(title: string, kicker: string, inner: string): string {
  return `<div style="margin:0 0 26px">
    <div style="font-size:12px;font-weight:700;color:#E8003D;text-transform:uppercase;letter-spacing:0.08em">${esc(kicker)}</div>
    <div style="font-size:19px;font-weight:800;color:#1A1A2E;margin:2px 0 8px">${esc(title)}</div>${inner}</div>`
}

const showHref = (s: DailyShow, campaign: string) => (s.path ? pageUrl(s.path, campaign) : eventUrl(s.slug, campaign))
const showLine = (s: DailyShow) => s.line ?? [formatShareWhen(s.startISO) ?? '', where(s.venueName, s.city)].filter(Boolean).join(' · ')

function showRow(s: DailyShow, campaign: string, withImage = false): string {
  const img = withImage && s.imageUrl
    ? `<td width="84" valign="top" style="padding:12px 12px 12px 0"><a href="${showHref(s, campaign)}"><img src="${esc(s.imageUrl)}" width="72" height="72" alt="" style="display:block;width:72px;height:72px;object-fit:cover;border-radius:8px"></a></td>`
    : ''
  const action = s.path
    ? `<a href="${showHref(s, campaign)}" style="display:inline-block;margin-top:8px;background:#E8003D;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;padding:8px 14px;border-radius:8px">See dates</a>`
    : buttons(s.slug, s.ticketsUrl, campaign)
  return `<tr>${img}<td valign="top" style="padding:12px 0;border-top:1px solid #e2e8f0">
    <a href="${showHref(s, campaign)}" style="font-size:15px;font-weight:800;color:#0f172a;text-decoration:none">${esc(s.title)}</a>
    <div style="font-size:13px;color:#475569;margin-top:2px">${esc(showLine(s))}</div>
    ${action}</td></tr>`
}

const table = (rows: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>`

export function buildDailyEmail(c: DailyContent, links: { unsubscribe: string; weekly: string | null }, now: Date = new Date()): { subject: string; html: string; text: string } {
  const subject = dailySubject(c, now)
  const html: string[] = []
  const text: string[] = []

  if (c.sales.length) {
    html.push(section('Tickets going on sale', 'Don’t miss it', table(c.sales.map(s => `<tr><td style="padding:12px 0;border-top:1px solid #e2e8f0">
      <a href="${eventUrl(s.slug, 'onsale')}" style="font-size:15px;font-weight:800;color:#0f172a;text-decoration:none">${esc(s.title)}</a>
      <div style="font-size:13px;font-weight:700;color:#E8003D;margin-top:2px">${s.kind === 'presale' ? `${esc(s.presaleName || 'Presale')} ` : 'General sale '}${esc(saleWhen(s.atISO, now) === 'now' ? 'is on now' : saleWhen(s.atISO, now))}</div>
      <div style="font-size:13px;color:#475569;margin-top:2px">${esc(where(s.venueName, s.city))}</div>
      ${buttons(s.slug, s.ticketsUrl, 'onsale')}
      ${s.more > 0 && s.artistSlug ? `<div style="margin-top:6px;font-size:13px"><a href="${pageUrl(`/artists/${s.artistSlug}`, 'onsale')}" style="color:#E8003D;font-weight:700;text-decoration:none">+ ${s.more} more date${s.more === 1 ? '' : 's'} →</a></div>` : ''}
    </td></tr>`).join(''))))
    text.push('TICKETS GOING ON SALE', ...c.sales.flatMap(s => [
      `- ${s.title} (${where(s.venueName, s.city)}): ${s.kind === 'presale' ? (s.presaleName || 'Presale') : 'General sale'} ${saleWhen(s.atISO, now)}`,
      `  ${eventUrl(s.slug, 'onsale')}`,
      ...(s.more > 0 && s.artistSlug ? [`  + ${s.more} more dates: ${pageUrl(`/artists/${s.artistSlug}`, 'onsale')}`] : []),
    ]), '')
  }

  if (c.newDates.length) {
    html.push(...c.newDates.map(a => section(a.name, a.kind === 'artist' ? 'New dates from an artist you follow' : 'New at a venue you follow',
      table(a.shows.map(s => showRow(s, 'new_dates')).join('')) +
      (a.more > 0 ? `<p style="margin:8px 0 0;font-size:13px"><a href="${pageUrl(`/${a.kind === 'artist' ? 'artists' : 'venues'}/${a.slug}`, 'new_dates')}" style="color:#E8003D;font-weight:700;text-decoration:none">See all ${a.shows.length + a.more} dates →</a></p>` : ''))))
    for (const a of c.newDates) {
      text.push(`NEW: ${a.name.toUpperCase()}`, ...a.shows.map(s => `- ${s.title}, ${[formatShareWhen(s.startISO), where(s.venueName, s.city)].filter(Boolean).join(', ')}: ${eventUrl(s.slug, 'new_dates')}`))
      if (a.more > 0) text.push(`  See all ${a.shows.length + a.more} dates: ${pageUrl(`/${a.kind === 'artist' ? 'artists' : 'venues'}/${a.slug}`, 'new_dates')}`)
      text.push('')
    }
  }

  if (c.news.length) {
    html.push(section('In the news', 'For you', c.news.map(n => `<div style="padding:10px 0;border-top:1px solid #e2e8f0">
      ${n.label ? `<div style="font-size:12px;color:#64748b">${esc(n.label)}</div>` : ''}
      <a href="${pageUrl(`/news/${n.slug}`, 'news')}" style="font-size:15px;font-weight:800;color:#0f172a;text-decoration:none">${esc(n.headline)}</a></div>`).join('')))
    text.push('IN THE NEWS', ...c.news.map(n => `- ${n.headline}: ${pageUrl(`/news/${n.slug}`, 'news')}`), '')
  }

  if (c.onSaleWeek.length) {
    html.push(section('On sale this week', 'Monday round-up', table(c.onSaleWeek.map(s => showRow(s, 'onsale_week', true)).join(''))))
    text.push('ON SALE THIS WEEK', ...c.onSaleWeek.map(s => `- ${s.title}, ${showLine(s)}: ${showHref(s, 'onsale_week')}`), '')
  }

  if (c.picks.length) {
    html.push(section(c.picksTitle, 'Picked for you', table(c.picks.map(s => showRow(s, 'picks', true)).join(''))))
    text.push(c.picksTitle.toUpperCase(), ...c.picks.map(s => `- ${s.title}, ${showLine(s)}: ${showHref(s, 'picks')}`), '')
  }

  const footer = `<p style="margin:10px 0 0;font-size:12px;color:#94a3b8;line-height:1.6">You get this ${c.weekly ? 'once a week' : 'once a day at most'} because you signed up at TheShowFinder${c.city ? ` (${esc(c.city)})` : ''}.
    ${links.weekly && !c.weekly ? `<a href="${esc(links.weekly)}" style="color:#94a3b8">Get it once a week instead</a> · ` : ''}<a href="${esc(links.unsubscribe)}" style="color:#94a3b8">Unsubscribe</a></p>`
  text.push(`You get this ${c.weekly ? 'once a week' : 'once a day at most'} because you signed up at TheShowFinder.`)
  if (links.weekly && !c.weekly) text.push(`Once a week instead: ${links.weekly}`)
  text.push(`Unsubscribe: ${links.unsubscribe}`)

  const body = `<!doctype html><html><body style="margin:0;background:#F5F5F0;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden">
      <tr><td style="background:#1A1A2E;padding:18px 24px;color:#ffffff;font-size:20px;font-weight:800">TheShow<span style="color:#E8003D">Finder</span>
        <span style="float:right;font-size:12px;font-weight:600;color:#cbd5e1;padding-top:6px">${c.weekly ? 'Your week' : 'Your daily update'}</span></td></tr>
      <tr><td style="padding:24px">${html.join('')}${footer}</td></tr>
    </table>
  </td></tr></table></body></html>`

  return { subject, html: body, text: text.join('\n') }
}

/** What went into one email, for the log and Admin -> Subscribers. */
export function dailySummary(c: DailyContent) {
  return {
    sales: c.sales.map(s => ({ id: s.eventId, title: s.title, kind: s.kind, at: s.atISO })),
    newDates: c.newDates.map(a => ({ name: a.name, ids: a.shows.map(s => s.id), titles: a.shows.map(s => `${s.title} (${s.city ?? ''})`), more: a.more })),
    news: c.news.map(n => ({ id: n.id, headline: n.headline })),
    onSaleWeek: c.onSaleWeek.map(s => ({ id: s.id, title: s.title })),
    picks: c.picks.map(s => ({ id: s.id, title: s.title, city: s.city })),
    city: c.city,
    weekly: c.weekly,
  }
}
