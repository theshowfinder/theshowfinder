// Batch review order (outreach plan, 18 Dec 2026): within an area, the leads most worth an email first. Pure.
import { looksLikeChain } from './outreach.ts'

export const BATCH_SIZE = 20
const GENERIC = /^(info|hello|enquir\w*|contact|general|hi|office|team|mail|hey|ask|bookings?|reservations?)$/i

export interface BatchLead { business_name: string; email: string; website: string | null; contact_name: string | null; distance_label: string | null; category: string; venueVisitors?: number }

export const isGenericInbox = (email: string) => GENERIC.test(email.split('@')[0] ?? '')

/** Higher is better: a named person +3, their own address (not info@ / hello@) +2, a short walk from the venue +1,
 *  its venue had 500+ visitors on our site in 30 days +2, a generic inbox −2, a chain or hotel −5 (shown last). */
export function leadScore(l: BatchLead): number {
  let s = 0
  if (l.contact_name?.trim()) s += 3
  if (isGenericInbox(l.email)) s -= 2; else s += 2
  const mins = Number((l.distance_label ?? '').match(/(\d+)-minute/)?.[1] ?? NaN)
  if (mins <= 5) s += 1
  if ((l.venueVisitors ?? 0) >= 500) s += 2
  if (looksLikeChain({ name: l.business_name, website: l.website, email: l.email }) || /hotel/i.test(l.category)) s -= 5
  return s
}

/** Why a lead might be one to leave out, shown beside it. */
export function leadWarnings(l: BatchLead): string[] {
  const out: string[] = []
  if (!l.contact_name?.trim()) out.push('no named person')
  if (isGenericInbox(l.email)) out.push('general inbox')
  if (looksLikeChain({ name: l.business_name, website: l.website, email: l.email })) out.push('chain?')
  if (/hotel/i.test(l.category)) out.push('hotel')
  return out
}
