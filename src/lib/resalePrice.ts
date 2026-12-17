// A resale "from" price we are willing to show. The StubHub feed sometimes carries a from-price far beyond anything on
// sale (The Nutcracker, Royal Opera House: £482 on 11 dates against £31 face value, 17 Dec 2026). The link is still
// right, so the button stays; only the price is left off when it is more than RESALE_MAX_FACTOR times face value.
// Pure module.
export const RESALE_MAX_FACTOR = 10

export function plausibleResaleFrom(resaleFrom: number | string | null | undefined, faceFrom: number | string | null | undefined): number | null {
  const r = resaleFrom == null ? NaN : Number(resaleFrom)
  if (!Number.isFinite(r) || r <= 0) return null
  const f = faceFrom == null ? NaN : Number(faceFrom)
  if (Number.isFinite(f) && f > 0 && r > f * RESALE_MAX_FACTOR) return null
  return r
}
