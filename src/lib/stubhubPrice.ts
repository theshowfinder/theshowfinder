// The StubHub catalog prices in US dollars; shown in pounds. Override with STUBHUB_USD_PER_GBP if the rate drifts.
const USD_PER_GBP = Number(process.env.STUBHUB_USD_PER_GBP) || 1.27
export function poundsFrom(usd: number | string | null): number | null {
  const n = Number(usd)
  return n > 0 ? Math.round(n / USD_PER_GBP) : null
}
