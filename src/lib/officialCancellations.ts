// Tours and shows their own promoters or acts called off altogether, recorded by hand with where they said so. Evidence for
// a repair a person approves (repairPlan.ts); nothing here takes anything off sale by itself. Pure module.
import { londonDay } from './performanceIdentity.ts'

export interface OfficialCancellation { tour: string; /** Every one of these has to be in the title. */ names: RegExp[]; from: string; to: string; saidOn: string; where: string }
export const OFFICIAL_CANCELLATIONS: OfficialCancellation[] = [
  // Both acts cancelled the whole 2027 UK and Ireland tour. Their statements: officialcharts.com; also nation.cymru, 24 Nov 2026.
  { tour: "Hear'Say & Liberty X - Popstars: The Originals, UK and Ireland 2027", names: [/\bhear\W?say\b/i, /\bliberty\s*x\b/i], from: '2027-04-01', to: '2027-05-31', saidOn: '2026-11-24', where: 'https://www.officialcharts.com/chart-news/hearsay-liberty-x-tour-cancelled/' },
]
export const officialCancellation = (title: string, start: string): OfficialCancellation | null => { const d = londonDay(start); return OFFICIAL_CANCELLATIONS.find(c => d >= c.from && d <= c.to && c.names.every(n => n.test(title))) ?? null }
