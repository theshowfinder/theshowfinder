// Gigsberg affiliate orders (sales through our links) in one shape. Gigsberg's order record layout is not documented
// to us, so each field is read from the names it is likely to use, and the whole record is kept as well (raw).
// Commission is Gigsberg's own figure when it gives one, else 9% of the order (programme terms), marked as an estimate.
// Pure module.

export const GIGSBERG_COMMISSION_RATE = 0.09

export interface GigsbergOrder {
  orderKey: string
  eventName: string | null
  quantity: number | null
  amount: number | null
  commission: number | null
  commissionEstimated: boolean
  currency: string | null
  status: string | null
  orderedAt: string | null
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

function pick(o: Obj, keys: string[]): unknown {
  for (const k of keys) {
    if (k.includes('.')) {
      const [a, b] = k.split('.')
      const inner = o[a]
      if (isObj(inner) && inner[b] != null && inner[b] !== '') return inner[b]
    } else if (o[k] != null && o[k] !== '') return o[k]
  }
  return null
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string') { const n = Number(v.replace(/[^0-9.-]/g, '')); return v.trim() && Number.isFinite(n) ? n : null }
  return null
}

function str(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() || null
  if (typeof v === 'number') return String(v)
  return null
}

function iso(v: unknown): string | null {
  const s = str(v)
  if (!s) return null
  const t = Date.parse(/^\d{4}-\d{2}-\d{2} \d/.test(s) ? s.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z') : s)
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

export function normaliseGigsbergOrder(raw: unknown): GigsbergOrder | null {
  if (!isObj(raw)) return null
  const key = str(pick(raw, ['order_id', 'id', 'orderId', 'reference']))
  if (!key) return null
  const amount = num(pick(raw, ['total', 'order_total', 'total_price', 'amount', 'price', 'sale_amount', 'value']))
  const given = num(pick(raw, ['commission', 'affiliate_commission', 'commission_amount', 'payout', 'earnings']))
  const commission = given ?? (amount != null ? Math.round(amount * GIGSBERG_COMMISSION_RATE * 100) / 100 : null)
  return {
    orderKey: key,
    eventName: str(pick(raw, ['event_name', 'eventName', 'event.name', 'event_title', 'event', 'name', 'performer1'])),
    quantity: num(pick(raw, ['quantity', 'qty', 'tickets', 'ticket_count', 'number_of_tickets'])),
    amount,
    commission,
    commissionEstimated: given == null && commission != null,
    currency: str(pick(raw, ['currency', 'currency_code', 'currency.code'])),
    status: str(pick(raw, ['status', 'order_status', 'state'])),
    orderedAt: iso(pick(raw, ['created_at', 'order_date', 'date', 'ordered_at', 'createdAt'])),
  }
}

export function money(amount: number | null, currency: string | null): string {
  if (amount == null) return '—'
  const sym = !currency || /^(gbp|£)$/i.test(currency) ? '£' : /^(eur|€)$/i.test(currency) ? '€' : /^(usd|\$)$/i.test(currency) ? '$' : `${currency} `
  return `${sym}${amount.toFixed(2)}`
}
