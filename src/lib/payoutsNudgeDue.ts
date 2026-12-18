// When a payouts reminder is due (src/lib/payoutsNudge.ts): a day after listing, then three days later, then never. Pure.
const DAY = 86_400_000
const FIRST_AFTER = 20 * 3_600_000, SECOND_AFTER = 3 * DAY

/** Which nudge (1 or 2) is due, or null. Pure. */
export function nudgeDue(listedAt: number, sent: number[], now: number): 1 | 2 | null {
  if (sent.length === 0) return now - listedAt >= FIRST_AFTER ? 1 : null
  if (sent.length === 1) return now - Math.max(...sent) >= SECOND_AFTER ? 2 : null
  return null
}

