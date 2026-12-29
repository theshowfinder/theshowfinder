// The real seo-files-check job, run at each time vercel.json schedules it, against a pretend live site.
import test, { before, beforeEach, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { startFixtureDb } from './support/fixture-db.mjs'

/* eslint-disable @typescript-eslint/no-explicit-any */
const JOB = '/api/cron/seo-files-check'
const schedule: string = JSON.parse(readFileSync('vercel.json', 'utf8')).crons.find((c: any) => c.path === JOB).schedule
/** Every start time in one day for "M H * * *" (lists and steps). */
function startsInADay(cron: string): Date[] {
  const [m, h] = cron.split(' ')
  const values = (f: string, max: number) => f.split(',').flatMap(p => { const [range, step] = p.split('/'); const [a, b] = range === '*' ? [0, max] : range.split('-').map(Number); const out = []; for (let i = a; i <= (step ? b ?? max : b ?? a); i += Number(step ?? 1)) out.push(i); return out })
  return values(h, 23).flatMap(hh => values(m, 59).map(mm => new Date(Date.UTC(2027, 0, 6, hh, mm, 44))))
}
const starts = startsInADay(schedule)

const realFetch = globalThis.fetch
let fx: any, GET: (r: Request) => Promise<Response>
let asked: string[] = [], emails: any[] = [], site: Record<string, { status?: number; body?: string; headers?: Record<string, string> }> = {}
const loc = (p: string) => `<url><loc>https://www.theshowfinder.com${p}</loc></url>`
const sitemap = (events = 6000) => `<?xml version="1.0"?><urlset>${loc('')}${Array.from({ length: events }, (_, i) => loc(`/events/show-${i}`)).join('')}${Array.from({ length: 1500 }, (_, i) => loc(`/venues/hall-${i}`) + loc(`/artists/act-${i}`)).join('')}${loc('/news/a')}${loc('/news/b')}</urlset>`
const count = (total: number, events: number) => ({ job: 'seo-files-check', status: 'ok', started_at: '2027-01-05T12:17:44Z', summary: { sitemapCounts: { total, events, venues: 1500, artists: 1500, cities: 0, news: 2 } } })

before(async () => {
  fx = await startFixtureDb({ tables: {} })
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: fx.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture', SUPABASE_SERVICE_ROLE_KEY: 'fixture', CRON_SECRET: 'fixture', RESEND_API_KEY: 're_fixture' })
  globalThis.fetch = async (input: any, init?: any) => {
    const u = new URL(String(input?.url ?? input))
    if (String(u).startsWith(fx.url)) return realFetch(input, init)
    if (u.hostname === 'api.resend.com') { emails.push(JSON.parse(init.body)); return Response.json({ id: 'x' }) }
    assert.equal(u.hostname, 'www.theshowfinder.com')
    asked.push(u.pathname)
    const kind = u.pathname.split('/')[1]
    const page = site[u.pathname] ?? site[`/${kind}/*`]
    const body = page?.body ?? (u.pathname === '/robots.txt' ? readFileSync('public/robots.txt', 'utf8') : u.pathname === '/sitemap.xml' ? sitemap() : '<html><h1>ok</h1></html>')
    const type = u.pathname === '/robots.txt' ? 'text/plain' : u.pathname === '/sitemap.xml' ? 'application/xml' : 'text/html'
    return new Response(body, { status: page?.status ?? 200, headers: { 'content-type': type, ...page?.headers } })
  }
  GET = (await import('@/app/api/cron/seo-files-check/route')).GET
})
after(async () => { globalThis.fetch = realFetch; await fx.close() })
beforeEach(() => { asked = []; emails = []; site = {}; fx.db.tables = { job_runs: [] }; fx.db.unsupported.length = 0 })
afterEach(() => { mock.timers.reset(); assert.deepEqual(fx.db.unsupported, []) })
async function run(at = starts[0]) {
  mock.timers.enable({ apis: ['Date'], now: at })
  const res = await GET(new Request(`https://x${JOB}`, { headers: { authorization: 'Bearer fixture' } }))
  mock.timers.reset()
  return await res.json() as any
}

test('the schedule is unchanged: every 3 hours', () => assert.equal(starts.length, 8, schedule))

for (const at of starts) test(`the ${at.toISOString().slice(11, 16)} run checks robots, sitemap and every page type`, async () => {
  const r = await run(at)
  assert.equal(r.success, true, r.error)
  for (const p of ['/robots.txt', '/sitemap.xml', '/', '/events', '/west-end', '/cities/London', '/cities/London/concerts']) assert.ok(asked.includes(p), `${p} was not checked`)
  for (const t of ['events', 'venues', 'artists', 'news']) assert.equal(asked.filter(p => new RegExp(`^/${t}/[^/]+$`).test(p)).length, 1, `one ${t} page`)
  assert.equal(asked.length, 11, 'no more requests than planned')
  assert.equal(emails.length, 0)
})

test('a challenged page is reported and emailed (it used to be skipped)', async () => {
  site['/cities/London'] = { status: 403, headers: { 'x-vercel-mitigated': 'challenge' } }
  const r = await run()
  assert.match(r.error, /\/cities\/London: security challenge \(HTTP 403\)/)
  assert.equal(emails.length, 1)
  assert.equal(fx.db.tables.job_runs[0].status, 'error')
})
test('a challenged robots.txt or sitemap is reported, and the fixed pages are still checked', async () => {
  site['/robots.txt'] = site['/sitemap.xml'] = { status: 403, headers: { 'x-vercel-mitigated': 'challenge' } }
  const r = await run()
  assert.equal(r.problems.length, 2)
  assert.ok(asked.includes('/west-end'))
})
test('every venue page noindex or 404 is a fault; one cancelled show is not', async () => {
  site['/venues/*'] = { body: '<meta name="robots" content="noindex, follow"/>' }
  assert.match((await run()).error, /\/venues\/.*marked noindex \(also \/venues\//)
  site = {}; asked = []
  await run(); const sampled = asked.find(p => p.startsWith('/events/'))!
  site[sampled] = { status: 404 }
  assert.equal((await run()).success, true)
})
test('a sharp fall in sitemap addresses is reported; the bad run does not become the new normal', async () => {
  fx.db.tables.job_runs = [count(9003, 6000), count(9010, 6007), count(8990, 5987)]
  site['/sitemap.xml'] = { body: sitemap(2500) }
  for (let i = 0; i < 4; i++) assert.match((await run()).error, /addresses fell 39% \(9003 to 5503\)/)
})
test('without the job secret nothing is fetched', async () => {
  assert.equal((await GET(new Request(`https://x${JOB}`))).status, 401)
  assert.equal(asked.length, 0)
})
