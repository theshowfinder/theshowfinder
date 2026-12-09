// Ticket-selling outreach: a short email to event organisers (found by the organiser finder) about selling their
// tickets through TheShowFinder. Separate from backlink outreach. Nothing is sent until Chris approves it on
// /admin/organisers. While paid tickets are still in Stripe's test mode the email offers free listings and free
// tickets only, and never promises paid ticket sales. Pure module (no '@/' imports) for node --test.

export const SITE = 'https://www.theshowfinder.com'
export const TICKET_OUTREACH_PER_DAY = 20
/** Daily limit: TICKET_OUTREACH_PER_DAY in Vercel raises it (Chris, 1 Dec 2026: more volume once sending is healthy), 5 to 60. */
export function ticketOutreachPerDay(setting: string | undefined = process.env.TICKET_OUTREACH_PER_DAY): number {
  const n = Math.floor(Number(setting))
  return Number.isFinite(n) && n > 0 ? Math.max(5, Math.min(60, n)) : TICKET_OUTREACH_PER_DAY
}
export const TICKET_FOLLOW_UP_DAYS = 7

export interface TicketProspect {
  id: string; name: string | null; city: string | null; email: string | null; sample_event: string | null; sample_venue: string | null
  events_seen: number | null; unsubscribe_token: string
  /** 'listings' = found from an event already on TheShowFinder; sample_event_url is then our page for it. */
  source?: string | null; sample_event_url?: string | null
}

/**
 * Their own short sign-up link (Chris, 1 Dec 2026: "a page similar to our sign up page for advertising"):
 * theshowfinder.com/sell/<ref> opens the listing form with their name, email and city filled in, and tells Chris
 * the first time they open it. The ref is the first 12 characters of their unsubscribe token.
 */
export const sellRef = (p: Pick<TicketProspect, 'unsubscribe_token'>) => p.unsubscribe_token.slice(0, 12)
export const sellLink = (p: Pick<TicketProspect, 'unsubscribe_token'>) => `${SITE}/sell/${sellRef(p)}`

const signOff = (p: TicketProspect) => ['', 'Chris', 'TheShowFinder', SITE, '', '—', `Don't want emails from us? ${SITE}/unsubscribe/${p.unsubscribe_token}`]

export function buildTicketEmail(p: TicketProspect, step: 'first' | 'follow_up', paidLive: boolean): { subject: string; text: string } {
  const name = p.name?.trim() || 'your events'
  // Found on our own listings: lead with their show, which is already on the site (9 Dec 2026).
  const ours = p.source === 'listings' && !!p.sample_event && !!p.sample_event_url?.startsWith(SITE)
  const subject = ours ? `${p.sample_event} is on TheShowFinder` : paidLive ? `Selling tickets for ${name}: keep 100% of your price` : `Free listings and free tickets for ${name}`
  if (step === 'follow_up') {
    return {
      subject: `Re: ${subject}`,
      text: ['Hi there,', '', `Just checking this reached you. ${paidLive ? 'Setting up takes about two minutes and there is no contract or monthly fee.' : 'Listing is free and takes about two minutes.'} If it isn't for you, no problem, I won't email again.`, ...signOff(p)].join('\n'),
    }
  }
  if (ours) return { subject, text: [
    'Hi there,', '',
    `I'm Chris from TheShowFinder, a UK site where people find what's on near them. Your show ${p.sample_event}${p.sample_venue ? ` at ${p.sample_venue}` : ''} is already listed with us: ${p.sample_event_url}`,
    '',
    paidLive
      ? 'Next time, you could sell the tickets through us as well. You keep 100% of your ticket price (buyers pay a small booking fee on top), you are paid as you sell, and there is no contract or monthly fee. QR tickets, a door scanner on your phone and your guest list come with it.'
      : 'Listing is free, and you can add your other shows yourself so they appear on our city and venue pages too.',
    '',
    'Your first event set up with us is boosted free: featured at the top of your city page until the night.',
    '',
    `Set one up (about two minutes): ${sellLink(p)}`,
    '',
    'Any questions, or anything wrong with the listing, just reply.',
    ...signOff(p)].join('\n') }
  const seen = p.sample_event ? ` I came across ${p.sample_event}${p.sample_venue ? ` at ${p.sample_venue}` : ''}.` : ''
  const lines = paidLive ? [
    'Hi there,', '',
    `I'm Chris from TheShowFinder, a UK site where people find what's on near them${p.city ? `, including ${p.city}` : ''}.${seen}`,
    '',
    'If you sell tickets for your events, you can sell them through us:',
    '',
    '- You keep 100% of your ticket price. Buyers pay a small booking fee on top.',
    `- You're paid as you sell, straight to your bank, not weeks after the event.`,
    '- Your event is listed free on our city and venue pages, where people look for things to do.',
    '- QR tickets by email, a door scanner on your phone and your guest list to download.',
    '- Free events cost nothing at all. No contract, no monthly fee.',
    '- Your first event with us is boosted free: featured at the top of your city page until the night.',
    '',
    'Already selling somewhere else? Paste your event link into the form and it fills itself in, or just reply with the link and I\'ll list it for you.',
    '',
    `How it works: ${SITE}/sell-tickets`,
    `Set up your first event (about two minutes, your details are already filled in): ${sellLink(p)}`,
    '',
    'Any questions, just reply.',
  ] : [
    'Hi there,', '',
    `I'm Chris from TheShowFinder, a UK site where people find what's on near them${p.city ? `, including ${p.city}` : ''}.${seen}`,
    '',
    'You can list your events on TheShowFinder free. They show on our city and venue pages, where people look for things to do, with a button to wherever you sell tickets. Your first event is boosted free, featured at the top of your city page until the night.',
    '',
    'Already listed somewhere? Paste your event link into the form and it fills itself in, or just reply with the link and I\'ll list it for you.',
    '',
    `Running a free event? You can also give out free tickets through us: QR tickets by email, a door scanner on your phone and your guest list to download, all free. ${SITE}/sell-tickets/free-event-tickets`,
    '',
    `List an event (about two minutes, your details are already filled in): ${sellLink(p)}`,
    '',
    'Any questions, just reply.',
  ]
  return { subject, text: [...lines, ...signOff(p)].join('\n') }
}
