// Official Premier League kick-offs (Geoff, 23 Dec 2026: five Christmas fixtures kept their original 3pm kick-off or
// date because Gigsberg's own pages were stale, and two of them had a second page on the right day). The Premier
// League's fixture feed (the JSON behind its Fantasy game, fantasy.premierleague.com/api: public, no key, unofficial
// but the same data premierleague.com shows) gives every fixture's confirmed UTC kick-off. A matched show takes that
// kick-off, any second page for the same fixture is folded into it, and the show is marked so no seller feed moves
// it back. Pure helpers here for node --test; the fetch and writes are in the facts check (step 0).

export interface PlTeam { id: number; name: string; short_name?: string }
export interface PlFixture { id: number; kickoff_time: string | null; team_h: number; team_a: number; provisional_start_time: boolean; finished?: boolean }

const SYNONYMS: Record<string, string> = {
  'manchester city': 'man city', 'manchester united': 'man utd', 'man united': 'man utd', 'manchester utd': 'man utd',
  'tottenham hotspur': 'spurs', 'tottenham': 'spurs', 'nottingham forest': 'nottm forest', 'notts forest': 'nottm forest',
  'brighton and hove albion': 'brighton', 'brighton hove albion': 'brighton', 'newcastle united': 'newcastle',
  'leeds united': 'leeds', 'hull city': 'hull', 'coventry city': 'coventry', 'ipswich town': 'ipswich',
  'wolverhampton wanderers': 'wolves', 'wolverhampton': 'wolves', 'west ham united': 'west ham', 'leicester city': 'leicester',
  'sheffield united': 'sheffield utd', 'luton town': 'luton', 'norwich city': 'norwich', 'stoke city': 'stoke', 'swansea city': 'swansea',
  'cardiff city': 'cardiff', 'birmingham city': 'birmingham', 'bristol city': 'bristol city', 'derby county': 'derby',
  'west bromwich albion': 'west brom', 'queens park rangers': 'qpr', 'blackburn rovers': 'blackburn', 'preston north end': 'preston',
}

/** One spelling per club: "AFC Bournemouth", "Bournemouth" -> "bournemouth"; "Nott'm Forest", "Nottingham Forest FC" -> "nottm forest". */
export function teamKey(name: string): string {
  const s = name.toLowerCase().replace(/&/g, ' and ').replace(/[’']/g, '').replace(/[^a-z ]+/g, ' ')
    .split(/\s+/).filter(w => w && !['fc', 'afc', 'the'].includes(w)).join(' ')
  return SYNONYMS[s] ?? s
}

// Not a league fixture: cups, other teams of the club, packages and extras sold as their own listing.
const NOT_LEAGUE = /\b(cup|trophy|shield|women|womens|wsl|u\d{2}|under ?\d{2}|academy|friendly|legends|charity|hospitality|premium|vip|package|parking|stadium tour|museum|experience)\b/i

/** "Aston Villa vs Leeds United" -> { home: "aston villa", away: "leeds" }; null when not a plain "X v Y" fixture. */
export function parseFixtureTitle(title: string): { home: string; away: string } | null {
  if (NOT_LEAGUE.test(title)) return null
  const clean = title.replace(/\s+at\s+[A-Z].*$/, '').replace(/\s+[-–|:]\s+.*$/, '').trim()
  const m = /^(.+?)\s+(?:vs?\.?|versus)\s+(.+)$/i.exec(clean)
  if (!m) return null
  return { home: teamKey(m[1]), away: teamKey(m[2]) }
}

export interface ShowRow { id: string; title: string; start_date: string; sellers: number; source: string | null }
export interface FixtureMatch { fixtureId: number; kickoff: string; keep: ShowRow; fold: ShowRow[]; move: boolean }

const londonDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))

/**
 * Each confirmed fixture (kick-off set, not provisional, not finished) and the live shows that are it: same home and
 * away club, within 4 days of the kick-off (TV picks move a game by a day or two). Not wider: the same two clubs can
 * meet in a cup a few weeks apart (tested on live data 23 Dec: Everton v Man City on 11 Jan and Man City v Everton on
 * 4 Feb would have been folded wrongly at 35 days). The page kept is the one already on the right day, then the one
 * with most sellers, then Ticketmaster's; the rest are folded into it.
 */
export function matchFixtures(teams: PlTeam[], fixtures: PlFixture[], shows: ShowRow[]): FixtureMatch[] {
  const name = new Map(teams.map(t => [t.id, teamKey(t.name)]))
  const parsed = shows.map(s => ({ s, p: parseFixtureTitle(s.title) })).filter(x => x.p)
  const out: FixtureMatch[] = []
  for (const f of fixtures) {
    if (!f.kickoff_time || f.provisional_start_time || f.finished) continue
    const h = name.get(f.team_h), a = name.get(f.team_a)
    if (!h || !a) continue
    const k = Date.parse(f.kickoff_time)
    const mine = parsed.filter(x => x.p!.home === h && x.p!.away === a && Math.abs(Date.parse(x.s.start_date) - k) <= 4 * 86_400_000).map(x => x.s)
    if (!mine.length) continue
    const day = londonDay(f.kickoff_time)
    mine.sort((x, y) => Number(londonDay(y.start_date) === day) - Number(londonDay(x.start_date) === day) || y.sellers - x.sellers || Number(!y.source) - Number(!x.source))
    const keep = mine[0]
    out.push({ fixtureId: f.id, kickoff: new Date(k).toISOString(), keep, fold: mine.slice(1), move: Date.parse(keep.start_date) !== k })
  }
  return out
}
