// Who gets "this needs your attention" emails (new listings, advertiser sign-ups, ticket sales, organisers ready to
// sell). ADMIN_ALERT_EMAIL in Vercel: one address or several, comma separated. Without it they go to
// hello@theshowfinder.com as before. Pure module (no '@/' imports) for node --test.

export const DEFAULT_ALERT_ADDRESS = 'hello@theshowfinder.com'

export function adminAlertRecipients(setting: string | undefined = process.env.ADMIN_ALERT_EMAIL): string[] {
  const list = (setting ?? '').split(/[,;\s]+/).map(s => s.trim().toLowerCase()).filter(s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))
  return list.length ? [...new Set(list)] : [DEFAULT_ALERT_ADDRESS]
}

/** "ShowFinder: New event live: X" style subject, kept short enough for a phone notification. */
export function alertSubject(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return `ShowFinder: ${clean.length > 110 ? clean.slice(0, 107) + '...' : clean}`
}
