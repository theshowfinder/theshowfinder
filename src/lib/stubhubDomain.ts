// UK football on StubHub goes to stubhub.ie (Chris, 18 Dec 2026). StubHub UK (stubhub.co.uk) does not sell ordinary
// tickets for UK league matches: our Arsenal v Man Utd, Southampton v Blackburn and Rangers v Hearts links all
// redirected to a team page with no match on it. The same event id on stubhub.ie has the seats (euros). StubHub
// International's affiliate newsletter (Dec 2026) says any of its local domains may be used except .com, links its
// own Premier League picks to stubhub.ie, and says 'Use stubhub.ie for global traffic'. Hospitality and VIP packages
// are sold on stubhub.co.uk and stay there. Pure module.

const PACKAGE = /\b(hospitality|vip|premium|package|executive box)\b/i

/** A StubHub catalogue row that is an ordinary football match ticket. */
export function isFootballMatch(labels: string[] | null | undefined, name: string | null | undefined): boolean {
  return !!labels?.some(l => /^football$/i.test(l)) && !PACKAGE.test(name ?? '')
}

/** The same StubHub page on stubhub.ie (any other URL unchanged). */
export function toStubHubIe(url: string): string {
  try {
    const u = new URL(url)
    if (!/(^|\.)stubhub\.co\.uk$/i.test(u.hostname)) return url
    u.hostname = 'www.stubhub.ie'
    return u.toString()
  } catch { return url }
}

/** A football fixture by its title on our site ("Arsenal vs Manchester United", "Luton Town V Cambridge United"). */
export function looksLikeFootballFixture(category: string | null | undefined, title: string): boolean {
  if (category !== 'sports' || PACKAGE.test(title)) return false
  if (!/\s(vs?\.?|v)\s/i.test(title)) return false
  return !/\b(rugby|rfc|rlfc|darts|snooker|boxing|cricket|tennis|nba|nfl|basketball|hockey|wolves v|warriors|rhinos|saints v|broncos|giants|kr\b)/i.test(title)
}
