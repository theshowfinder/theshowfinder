// Who the ticket-selling emails are for (Chris, 9 Dec 2026: "we are not sending emails to the right people").
// The first finder took every Eventbrite organiser in a city: professional institutes, a law firm, food banks,
// hotel groups and restaurants. These emails are for people who put on gigs, club nights, comedy, theatre and
// festivals and sell tickets for them. Pure module for node --test.

// What their events are: an entertainment night people buy a ticket for.
const ENTERTAINMENT = /\b(gigs?|live\s+music|live\b|band|bands|tribute|dj|djs|club\s*night|night|nights|rave|party|parties|disco|techno|house\s+(music|party)|houseparty|drum\s*(&|and)\s*bass|dnb|jungle|garage|grime|hip[\s-]?hop|r&b|reggae|soul|funk|jazz|blues|folk|rock|punk|metal|indie|acoustic|open\s+mic|karaoke|comedy|comedian|stand[\s-]?up|improv|panto|pantomime|musical|theatre|theater|play|opera|ballet|cabaret|burlesque|drag|circus|magic|festival|fest|all[\s-]?dayer|weekender|concert|orchestra|choir|tour|launch|showcase|headline|support|presents|ceilidh|quiz\s+night|bingo)\b/i

// Who they are not: organisations whose events are meetings, courses, fundraising or eating out.
const NOT_A_PROMOTER = /\b(institute|chartered|chamber|council|university|college|school|academy\s+trust|nhs|church|cathedral|diocese|parish|charity|hospices?|foundation|start[\s-]?ups?|parking|matchday|private\s+view|food\s*bank|project|association|federation|network|networking|business|consult\w*|solicitors?|law|legal|accountan\w*|recruit\w*|training|courses?|coaching|wellbeing|yoga|pilates|fitness|running|marathon|cycling|restaurant|kitchen|cafe|café|bistro|hotels?|resorts?|spa|museum|library|gallery|ltd\s+t\/a|plc|group\s+ltd|agency|recruitment|estate|property|webinar|conference|summit|expo|fair|market|workshop|paint\s*(&|and)\s*sip|sip\s*(&|and)\s*paint|craft)\b/i

export interface PromoterLike {
  name: string | null
  sample_event: string | null
  events_seen?: number | null
}

/** Is this organiser someone who sells tickets to entertainment events? Returns why not, or null when they fit. */
export function promoterMisfit(p: PromoterLike): string | null {
  const name = p.name ?? ''
  const event = p.sample_event ?? ''
  if (NOT_A_PROMOTER.test(name)) return 'not an entertainment promoter (name)'
  if (!ENTERTAINMENT.test(`${event} ${name}`)) return 'events are not gigs, club nights, comedy or theatre'
  if (NOT_A_PROMOTER.test(event) && !/\b(gig|club\s*night|comedy|live\s+music|dj|rave|festival)\b/i.test(event)) return 'event is a workshop, course or meeting'
  return null
}

/** For the finder: is a listed event an entertainment night worth noting its organiser? */
export const isEntertainmentEvent = (title: string | null | undefined) =>
  !!title && ENTERTAINMENT.test(title) && !/\b(webinar|conference|networking|training|course|workshop|paint\s*(&|and)\s*sip|sip\s*(&|and)\s*paint|yoga|fitness|run)\b/i.test(title)

/** Eventbrite browse categories that list promoters' nights (checked 9 Dec 2026 on /d/united-kingdom--leeds/...). */
export const PROMOTER_CATEGORIES = ['music--performances', 'live-music', 'gigs', 'nightlife', 'comedy', 'theatre'] as const

/** Ticket sites whose organiser has their own page (and so a findable website / contact). */
export function ticketSiteOrganiser(url: string | null | undefined): { site: 'ticketsource' | 'tickettailor'; slug: string; page: string } | null {
  if (!url) return null
  let u: URL
  try { u = new URL(url) } catch { return null }
  const host = u.hostname.replace(/^www\./, '')
  const parts = u.pathname.split('/').filter(Boolean)
  if (/^ticketsource\.(co\.uk|com)$/.test(host) && parts[0] && !['whats-on', 'event', 'booking', 'checkout', 'search'].includes(parts[0])) {
    return { site: 'ticketsource', slug: parts[0].toLowerCase(), page: `https://www.${host}/${parts[0]}` }
  }
  if (host === 'tickettailor.com' && parts[0] === 'events' && parts[1]) {
    return { site: 'tickettailor', slug: parts[1].toLowerCase(), page: `https://www.tickettailor.com/events/${parts[1]}` }
  }
  return null
}

const SOCIAL_OR_TICKET = /(^|\.)(facebook|instagram|twitter|x|tiktok|youtube|linkedin|linktr|ticketsource|tickettailor|eventbrite|skiddle|stripe|google|apple|gstatic|cloudflare|paypal|whatsapp|wa\.me|cdn|cookiebot|onetrust)\./i

/** An organiser's page on a ticket site: their name and their own website / socials, if they list them. */
export function organiserPageDetails(html: string): { name: string | null; website: string | null; facebook: string | null; instagram: string | null } {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1] ?? html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? null
  const name = og ? og.replace(/\s*[|\-–]\s*(TicketSource|Ticket Tailor).*$/i, '').replace(/&amp;/g, '&').trim().slice(0, 120) || null : null
  const hrefs = [...html.matchAll(/href=["'](https?:\/\/[^"'#\s]+)["']/gi)].map(m => m[1])
  const host = (h: string) => { try { return new URL(h).hostname.replace(/^www\./, '') } catch { return '' } }
  const website = hrefs.find(h => { const x = host(h); return !!x && !SOCIAL_OR_TICKET.test(`.${x}`) && x.includes('.') }) ?? null
  const facebook = hrefs.find(h => /(^|\.)facebook\.com\/(?!sharer|share|tr|plugins)/i.test(host(h) + new URL(h).pathname)) ?? null
  const instagram = hrefs.find(h => /instagram\.com\/[^/?]+/i.test(h) && !/instagram\.com\/(p|reel|explore)\//i.test(h)) ?? null
  return { name, website, facebook, instagram }
}
