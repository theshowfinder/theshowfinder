// What the Gigsberg sweep and ticket checks say about themselves: all of it, part of it, or nothing worth the name. A run
// that left something out is never a clean success. Pure module.
export interface Outcome { success: boolean; partial?: true; error?: string }
const outcome = (why: string, failed: boolean): Outcome => !why ? { success: true } : { success: false, ...(failed ? {} : { partial: true as const }), error: why }

/** Places one lap tries. All of them failing is an outage. */
const ALL_PLACES = 40
export function sweepOutcome(stats: { failedCities: number; failedWindows?: number; errors: number }, verify: { candidates: number; errors: number; detail?: string }): Outcome {
  const none = stats.failedCities >= ALL_PLACES, blocked = /^(control check|candidate query) failed/.test(verify.detail ?? '')
  return outcome([
    none ? 'no place could be read' : stats.failedCities ? `${stats.failedCities} place${stats.failedCities > 1 ? 's' : ''} not fully read${stats.failedWindows ? ` (${stats.failedWindows} date ranges)` : ''}` : '',
    stats.errors ? `${stats.errors} catalogue rows not written` : '',
    blocked ? verify.detail! : verify.errors ? `${verify.errors} of ${verify.candidates} listings that may be gone could not be checked` : '',
  ].filter(Boolean).join('; '), none)
}

export const inventoryOutcome = (r: { checked: number; failed: number; writeErrors: number }): Outcome => outcome([
  r.failed ? `${r.failed} of ${r.checked} ticket checks got no answer` : '', r.writeErrors ? `${r.writeErrors} results not written` : '',
].filter(Boolean).join('; '), r.failed > r.checked / 2)
