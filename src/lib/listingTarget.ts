// Which event page really opens for a listing. Three things send one listing to another, each stored in its own place:
// merged_into (folded copies), listing_hides (hidden copies, the reason names the listing kept) and event_canonical_map
// (grouped copies). They can point at each other: on 29 Dec 2026, 67 grouped copies named a page that had itself been
// merged and 57 one that was hidden, often back into the first listing, so neither page could be indexed. This follows
// the trail to its end, for the page's redirects and canonical tag and for the sitemap alike.
// Pure apart from the lookup it is given, so it runs under node --test.
import { isListingAddon } from './listingAddons.ts'
import { isEventPast } from './pastEvents.ts'
import { LIVE_EVENT_STATUSES } from './listedEvents.ts'
import { isAttraction } from './eventMix.ts'

export interface ListingRow {
  id: string
  slug: string
  title: string
  status: string
  start_date: string
  merged_into: string | null
  hidden: boolean
  /** The listing a hidden copy was kept as, when its reason names one. */
  twin: string | null
}

/** The listing named in a hide's reason ("Listed twice: same title, venue and start time as <id>"). */
export function hiddenTwinId(reason: string | null | undefined): string | null {
  return /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(reason ?? '')?.[0]?.toLowerCase() ?? null
}

/**
 * The listing whose page opens (200) when someone is sent to `id`, or null when there is none: gone, an add-on, not
 * live, already past, or hidden with nothing kept. A copy merged into a page that no longer opens stands on its own.
 * Copies merged into each other would each send visitors to the other, so one of them (the lowest id) is the page.
 */
export async function openListing(id: string, get: (id: string) => Promise<ListingRow | null> | ListingRow | null): Promise<ListingRow | null> {
  const trail: ListingRow[] = []
  const standsAlone = (rows: ListingRow[]) => rows.findLast(r => !r.hidden) ?? null
  for (let next = id; ;) {
    const loop = trail.findIndex(r => r.id === next)
    if (loop >= 0) return trail.slice(loop).filter(r => !r.hidden).sort((a, b) => a.id < b.id ? -1 : 1)[0] ?? standsAlone(trail)
    const row = await get(next)
    if (!row || isListingAddon(row.title) || !LIVE_EVENT_STATUSES.includes(row.status) || isEventPast(row.start_date)) return standsAlone(trail)
    const onward = row.hidden ? row.twin : row.merged_into
    if (!onward) return row.hidden ? standsAlone(trail) : row
    trail.push(row)
    next = onward
  }
}

const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/**
 * Where an address whose listing was removed may go. The listing is gone, so its venue and date are not known, and
 * other dates with the same name prove nothing: a tour can have two nights left in one town (review, 30 Dec 2026).
 * Only the address itself is evidence. It is enough for timed entry to a place that the listing is named after
 * ("Twist Museum - ..." at Twist Museum): every slot is entry to that same place. Anything else stays a 404.
 */
export function sameRunSlug(stem: string, rows: Array<{ slug: string; title: string; venue: { name: string } | null }>): string | null {
  const same = rows.filter(r => r.slug.length === stem.length + 9 && r.slug.startsWith(`${stem}-`))
  const first = same[0], place = slugOf(first?.venue?.name ?? '')
  if (!place || !`${stem}-`.startsWith(`${place}-`) || same.some(r => slugOf(r.venue?.name ?? '') !== place)) return null
  return isAttraction({ title: first.title, venue_name: first.venue!.name }) ? first.slug : null
}
