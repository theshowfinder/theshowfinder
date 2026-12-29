// Read-only look at the LIVE public site: reads the sitemap, then opens a small random sample of each page type,
// one request at a time. Never follows /out/ links (no affiliate clicks) and never submits anything.
//   node scripts/release/live-baseline.mjs [perType=8] > baseline.json
const BASE = process.env.BASE_URL ?? 'https://www.theshowfinder.com'
const PER_TYPE = Number(process.argv[2] ?? 8)
const PAUSE_MS = 700
const headers = { 'user-agent': 'TheShowFinder-release-check/1.0 (+https://www.theshowfinder.com)' }
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function get(url) {
  const t = Date.now()
  try {
    const res = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(40_000) })
    const body = await res.text()
    return { status: res.status, ms: Date.now() - t, body, location: res.headers.get('location'), cache: res.headers.get('x-vercel-cache'), mitigated: res.headers.get('x-vercel-mitigated'), xrobots: res.headers.get('x-robots-tag') }
  } catch (err) {
    return { status: 0, ms: Date.now() - t, body: '', error: String(err) }
  }
}
const attr = (html, re) => re.exec(html)?.[1] ?? null
const typeOf = url => {
  const p = new URL(url).pathname.split('/').filter(Boolean)
  if (p.length === 0) return 'home'
  if (p[0] === 'cities') return p.length > 2 ? 'city-sub' : 'city'
  if (['events', 'artists', 'venues', 'news', 'west-end', 'promoters', 'guides', 'sell-tickets'].includes(p[0]) && p.length > 1) return p[0]
  return 'static'
}

const out = { at: new Date().toISOString(), base: BASE, perType: PER_TYPE, crawlerFiles: {}, sitemap: {}, byType: {}, notFound: [], problems: [] }
for (const f of ['/robots.txt', '/sitemap.xml']) {
  const tries = []
  let last
  for (let i = 0; i < 3; i++) { last = await get(BASE + f); tries.push({ status: last.status, ms: last.ms, mitigated: last.mitigated ?? undefined }); await sleep(PAUSE_MS) }
  out.crawlerFiles[f] = tries
  if (f === '/sitemap.xml') out.urls = [...last.body.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1].replaceAll('&amp;', '&'))
}
const groups = Object.groupBy(out.urls, typeOf)
out.sitemap = { total: out.urls.length, unique: new Set(out.urls).size, byType: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])) }
delete out.urls

for (const [type, urls] of Object.entries(groups)) {
  const sample = [...urls].sort(() => Math.random() - 0.5).slice(0, PER_TYPE)
  const row = { checked: 0, ok200: 0, noindex: 0, canonicalSelf: 0, h1: 0, ms: [], cache: {} }
  for (const url of sample) {
    const r = await get(url)
    const robots = attr(r.body, /<meta name="robots" content="([^"]*)"/i) ?? ''
    const canonical = attr(r.body, /<link rel="canonical" href="([^"]*)"/i)?.replaceAll('&amp;', '&')
    const noindex = /noindex/i.test(`${robots} ${r.xrobots ?? ''}`)
    const same = !!canonical && decodeURI(canonical).replace(/\/$/, '') === decodeURI(url).replace(/\/$/, '')
    row.checked++; row.ms.push(r.ms)
    row.ok200 += r.status === 200; row.noindex += noindex; row.canonicalSelf += same; row.h1 += /<h1[\s>]/.test(r.body)
    row.cache[r.cache ?? 'none'] = (row.cache[r.cache ?? 'none'] ?? 0) + 1
    if (r.status !== 200 || noindex || !same) out.problems.push({ type, url, status: r.status, location: r.location ?? undefined, mitigated: r.mitigated ?? undefined, noindex, canonical })
    await sleep(PAUSE_MS)
  }
  row.ms.sort((a, b) => a - b)
  row.msMedian = row.ms[Math.floor(row.ms.length / 2)]; row.msMax = row.ms.at(-1); delete row.ms
  out.byType[type] = row
}
for (const p of ['/events/release-check-no-such-event', '/venues/release-check-no-such-venue', '/artists/release-check-no-such-artist', '/cities/NoSuchCity', '/news/release-check-no-such-story', '/release-check-no-such-page']) {
  const r = await get(BASE + p)
  out.notFound.push({ path: p, status: r.status, noindex: /noindex/i.test(attr(r.body, /<meta name="robots" content="([^"]*)"/i) ?? '') })
  await sleep(PAUSE_MS)
}
console.log(JSON.stringify(out, null, 2))
