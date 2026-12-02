// What needs Chris, in one ordered list (Chris, 2 Dec 2026: "the admin page is crazy... I need to easily see what needs
// doing"). Shared by the admin home and the morning email. Pure module (no '@/' imports) for node --test: the counts
// come in, the list (wording, order, links) comes out.

export type Urgency = 'urgent' | 'today' | 'soon'

export interface TodoCounts {
  listingsWaiting: number
  listingsSoon: Array<{ title: string; date: string }>   // waiting listings whose event is within 7 days
  advertiserApplications: number
  businessesClickedNoSignup: number
  outreachReplies: number
  organiserReplies: number
  promotersOpenedLink: number
  newsToReview: number
  socialReady: number
  decisions: number
  listingChecks: number
  failedJobs: Array<{ job: string; error: string | null }>
  businessesToReview: number
}

export interface TodoItem { key: string; urgency: Urgency; title: string; why: string; href: string; count: number; details?: string[] }

const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function buildTodo(c: TodoCounts, site = ''): TodoItem[] {
  const items: TodoItem[] = []
  if (c.listingsWaiting) {
    items.push({
      key: 'listings', urgency: c.listingsSoon.length ? 'urgent' : 'today', count: c.listingsWaiting, href: `${site}/admin/event-submissions`,
      title: `${s(c.listingsWaiting, 'organiser listing')} waiting for your OK`,
      why: c.listingsSoon.length
        ? 'Some of these events are within a week. An organiser is waiting: approve, or reject with a reason they can act on.'
        : 'An organiser is waiting for their event to go live. Approve, or reject with a reason they can act on.',
      details: c.listingsSoon.map(l => `${l.title} (${l.date})`),
    })
  }
  if (c.failedJobs.length) {
    items.push({
      key: 'jobs', urgency: 'urgent', count: c.failedJobs.length, href: `${site}/admin/health`,
      title: `${s(c.failedJobs.length, 'automatic job')} failed in the last day`,
      why: 'Something that normally runs by itself did not finish. Usually it fixes itself on the next run; if it repeats, ask Claude to look.',
      details: c.failedJobs.slice(0, 5).map(j => `${j.job}${j.error ? `: ${j.error.slice(0, 120)}` : ''}`),
    })
  }
  if (c.outreachReplies + c.organiserReplies) {
    items.push({
      key: 'replies', urgency: 'today', count: c.outreachReplies + c.organiserReplies, href: `${site}/admin/outreach?status=replied`,
      title: `${s(c.outreachReplies + c.organiserReplies, 'reply', 'replies')} from businesses or organisers`,
      why: 'Someone answered our email. A quick personal reply is the best chance of a sign-up.',
    })
  }
  if (c.advertiserApplications) {
    items.push({ key: 'ads', urgency: 'today', count: c.advertiserApplications, href: `${site}/admin/advertiser-applications`, title: `${s(c.advertiserApplications, 'new advertiser')} to set live`, why: 'A business signed up. Check their details and set their listing live.' })
  }
  if (c.businessesClickedNoSignup) {
    items.push({ key: 'clickers', urgency: 'today', count: c.businessesClickedNoSignup, href: `${site}/admin/outreach`, title: `${s(c.businessesClickedNoSignup, 'business')} clicked but didn't sign up`, why: 'They looked at the offer. Send the one-tap personal follow-up from the Outreach page.' })
  }
  if (c.promotersOpenedLink) {
    items.push({ key: 'promoters', urgency: 'today', count: c.promotersOpenedLink, href: `${site}/admin/organisers`, title: `${s(c.promotersOpenedLink, 'promoter')} opened their sign-up link but haven't listed`, why: 'They are interested. A short personal note often gets the first listing.' })
  }
  if (c.newsToReview) items.push({ key: 'news', urgency: 'soon', count: c.newsToReview, href: `${site}/admin/news?status=pending`, title: `${s(c.newsToReview, 'news story', 'news stories')} to review`, why: 'Tour announcements waiting to be published.' })
  if (c.socialReady) items.push({ key: 'social', urgency: 'soon', count: c.socialReady, href: `${site}/admin/social`, title: `${s(c.socialReady, 'social post')} ready to post`, why: 'Images and captions are ready to share.' })
  if (c.decisions) items.push({ key: 'decisions', urgency: 'soon', count: c.decisions, href: `${site}/admin/decisions`, title: `${s(c.decisions, 'data decision')} (duplicates and matches)`, why: 'Is this the same show? Quick yes/no checks that keep listings tidy.' })
  if (c.listingChecks) items.push({ key: 'checks', urgency: 'soon', count: c.listingChecks, href: `${site}/admin/listing-check`, title: `${s(c.listingChecks, 'listing')} flagged by the daily check`, why: 'Possible problems on live pages (wrong date, missing seller).' })
  if (c.businessesToReview) items.push({ key: 'review', urgency: 'soon', count: c.businessesToReview, href: `${site}/admin/outreach/review`, title: `${s(c.businessesToReview, 'business', 'businesses')} found, waiting for your quick review`, why: 'Tick out the wrong ones; the rest get the outreach email.' })
  const rank: Record<Urgency, number> = { urgent: 0, today: 1, soon: 2 }
  return items.sort((a, b) => rank[a.urgency] - rank[b.urgency])
}

/** The morning email: only the things that need Chris, most urgent first. Null when there is nothing to do. */
export function buildTodoEmail(items: TodoItem[]): { subject: string; lines: string[] } | null {
  const mine = items.filter(i => i.urgency !== 'soon')
  if (!mine.length) return null
  const urgent = mine.filter(i => i.urgency === 'urgent').length
  const subject = `${urgent ? 'Urgent: ' : ''}${s(mine.length, 'thing')} need${mine.length === 1 ? 's' : ''} you today`
  const lines: string[] = ['Good morning. Here is what needs you on TheShowFinder today, most urgent first:', '']
  for (const i of mine) {
    lines.push(`${i.urgency === 'urgent' ? '[URGENT] ' : ''}${i.title}`, i.why, ...(i.details ?? []).map(d => `- ${d}`), i.href, '')
  }
  const later = items.filter(i => i.urgency === 'soon')
  if (later.length) lines.push(`When you have time: ${later.map(i => i.title).join('; ')}.`, '')
  lines.push('Everything is on one page: https://www.theshowfinder.com/admin')
  return { subject, lines }
}

/** Why a listing was held, in plain words with what to do (shown on the Organiser listings page). */
export function explainHold(reason: string | null): string {
  const r = reason ?? ''
  if (/^Ticket link goes to/.test(r)) return `${r}. Usually fine: it is often the organiser's own website or the venue's. Open the link, check it's a real event, then approve.`
  if (/First paid-ticket event/.test(r)) return 'Their first event selling tickets through us. Check it looks like a real event (venue, date, price), then approve. Tickets only go on sale once they finish Stripe sign-up.'
  if (/add-on/.test(r)) return `${r}. Approve only if it really is an event people go to.`
  if (/web links/.test(r)) return `${r}. Usually just a band or venue listing their socials. Glance at the description and approve unless it looks like spam.`
  if (/capitals/.test(r)) return `${r}. Usually fine; approve.`
  return r || 'Held for a quick look.'
}
