import { lookup } from 'node:dns/promises'
import { importableUrl, isPrivateAddress } from '@/lib/eventImport'

// Fetch a page or picture someone gave us a link to (List your event import), safely: public web addresses only
// (checked again after every redirect), a short timeout and a size cap, with an honest user agent.
export const IMPORT_USER_AGENT = 'TheShowFinderBot/1.0 (+https://www.theshowfinder.com/list-your-event; fetches a page an organiser asked us to read)'

export async function safeFetch(raw: string, opts: { maxBytes: number; accept: string; timeoutMs?: number }): Promise<{ url: string; contentType: string; body: Buffer } | { error: string }> {
  let url = importableUrl(raw)
  for (let hop = 0; url && hop < 4; hop++) {
    try {
      const addrs = await lookup(url.hostname, { all: true })
      if (!addrs.length || addrs.some(a => isPrivateAddress(a.address))) return { error: 'That address can’t be reached.' }
    } catch {
      return { error: 'We couldn’t find that website. Check the link.' }
    }
    let res: Response
    try {
      res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': IMPORT_USER_AGENT, Accept: opts.accept, 'Accept-Language': 'en-GB,en;q=0.8' }, signal: AbortSignal.timeout(opts.timeoutMs ?? 8000) })
    } catch {
      return { error: 'That page took too long to answer.' }
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location')
      url = next ? importableUrl(new URL(next, url).toString()) : null
      continue
    }
    if (!res.ok) return { error: res.status === 403 || res.status === 429 ? 'That site doesn’t let us read the page.' : 'That page couldn’t be opened.' }
    const len = Number(res.headers.get('content-length') ?? 0)
    if (len > opts.maxBytes) return { error: 'That file is too big.' }
    const reader = res.body?.getReader()
    if (!reader) return { error: 'That page was empty.' }
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > opts.maxBytes) { await reader.cancel().catch(() => {}); return { error: 'That file is too big.' } }
      chunks.push(value)
    }
    return { url: url.toString(), contentType: res.headers.get('content-type') ?? '', body: Buffer.concat(chunks) }
  }
  return { error: url ? 'Too many redirects.' : 'That doesn’t look like a web link.' }
}
