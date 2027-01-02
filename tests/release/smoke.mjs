// Builds the site against invented data, starts it on this machine and checks the main public pages, crawler files,
// ticket buttons and the paid-ticket journey. No production database, payments, emails or affiliate clicks: see
// support/fixture-db.mjs and support/no-outside-network.mjs.
//   node tests/release/smoke.mjs            build, start, check
//   node tests/release/smoke.mjs --no-build reuse the last fixture build
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { startFixtureDb } from './support/fixture-db.mjs'
import * as site from './support/site-fixtures.mjs'
import { ukDay } from './support/rows.mjs'

const { EVENTS, TICKET, ORDER_ID, ORDER_TOKEN } = site
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DB_PORT = 54399, PORT = 3199
const BASE = `http://127.0.0.1:${PORT}`, LIVE = 'https://www.theshowfinder.com'
const MARK = path.join(ROOT, '.next/release-fixture-build')
const WEBHOOK_SECRET = 'whsec_fixture', CRON_SECRET = 'cron_fixture'

const fx = await startFixtureDb({ ...site, port: DB_PORT })
// Only what the site needs, all placeholders. Real keys in the caller's shell or .env.local are overridden or blanked.
const blank = Object.fromEntries([...Object.keys(process.env), ...(existsSync(path.join(ROOT, '.env.local')) ? [...readFileSync(path.join(ROOT, '.env.local'), 'utf8').matchAll(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/gm)].map(m => m[1]) : [])]
  .filter(k => /KEY|SECRET|TOKEN|PASS|SUPABASE|STRIPE|RESEND|ZOHO|SMTP|GIGSBERG|IMPACT|TICKETMASTER|FEED_URL|MAILBOX|OUTREACH/.test(k)).map(k => [k, '']))
const env = {
  ...process.env, ...blank, NEXT_TELEMETRY_DISABLED: '1',
  NEXT_PUBLIC_SUPABASE_URL: fx.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture', SUPABASE_SERVICE_ROLE_KEY: 'fixture',
  RESEND_API_KEY: 're_fixture', STRIPE_TICKETS_SECRET_KEY: 'sk_test_fixture', STRIPE_TICKETS_WEBHOOK_SECRET: WEBHOOK_SECRET, CRON_SECRET,
  NEXT_ADAPTER_PATH: path.join(ROOT, 'tests/release/support/record-outputs.mjs'), RELEASE_FIXTURE_URL: fx.url, NODE_OPTIONS: `--import=${pathToFileURL(path.join(ROOT, 'tests/release/support/no-outside-network.mjs')).href}`,
}
const next = path.join(ROOT, 'node_modules/next/dist/bin/next')
const results = []
let server, serverLog = ''

async function check(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`  ok    ${name}`) }
  catch (err) { results.push({ name, ok: false, detail: err.message }); console.log(`  FAIL  ${name}\n        ${err.message}`) }
}
class Expected extends Error {}
const expect = (cond, msg) => { if (!cond) throw new Expected(msg) }

const browser = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36', 'accept-language': 'en-GB', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
async function open(p, init = {}) {
  const res = await fetch(BASE + p, { redirect: 'manual', headers: browser, signal: AbortSignal.timeout(60_000), ...init })
  const html = await res.text()
  const tag = re => re.exec(html)?.[1]?.replaceAll('&amp;', '&') ?? null
  return { status: res.status, html, location: res.headers.get('location'), type: res.headers.get('content-type') ?? '', canonical: tag(/<link rel="canonical" href="([^"]*)"/), noindex: /noindex/.test(`${tag(/<meta name="robots" content="([^"]*)"/) ?? ''}${res.headers.get('x-robots-tag') ?? ''}`), title: tag(/<title>([^<]*)<\/title>/) }
}
const setFailing = tables => fetch(`${fx.url}/__fail`, { method: 'POST', body: JSON.stringify(tables) })
const eventPath = e => `/events/${e.slug}`
// Opened for the first time by the outage checks, so nothing may cache them before.
const OUTAGE_ONLY = /Leeds|leeds|outage|late-show|priced-gig|promotions|partners|phantom/

/** The Event block of a page's structured data, or null. */
const eventMarkup = html => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map(m => JSON.parse(m[1])).find(d => /Event$/.test(d['@type'])) ?? null
async function structuredData() {
  console.log('\nStructured data says what the page says')
  const of = async k => eventMarkup((await open(eventPath(EVENTS[k]))).html)
  const S = 'https://schema.org/'
  await check('show with sellers: scheduled, an offer that claims no stock, real venue, the promoter the seller names', async () => {
    const m = await of('compared')
    expect(m?.eventStatus === S + 'EventScheduled' && m.offers && !m.offers.availability && Number(m.offers.price) === 25 && m.offers.url === LIVE + eventPath(EVENTS.compared), JSON.stringify(m?.offers))
    expect(m.location.name === 'Fixture Hall' && m.location.address.postalCode === 'DE1 1AA' && m.startDate === ukDay(EVENTS.compared.start_date) && m.organizer?.name === 'Fixture Live Ltd', JSON.stringify(m))
  })
  for (const [k, status] of [['cancelled', 'EventCancelled'], ['postponed', 'EventPostponed']]) await check(`${k} show: ${status}, nothing to buy, no invented organiser`, async () => {
    const m = await of(k); expect(m?.eventStatus === S + status && !m.offers && !m.organizer, JSON.stringify(m))
  })
  await check('a show that only vanished from its seller claims neither "cancelled" nor "going ahead"', async () => { for (const k of ['vanished', 'unlisted']) expect(await of(k) === null, `${k} has Event markup`) })
  await check('sold out: SoldOut. Sale not open: its date, not "in stock"', async () => {
    const a = await of('soldOut0'), b = await of('notOnSale')
    expect(a?.offers?.availability === S + 'SoldOut' && b?.offers && !b.offers.availability && b.offers.validFrom === EVENTS.notOnSale.onsale_date, JSON.stringify([a?.offers, b?.offers]))
  })
  await check('sold out with nobody selling it, and an empty resale page: no offer', async () => {
    const a = await of('soldOutNoSeller'), b = await of('emptyResale')
    expect(a?.eventStatus === S + 'EventScheduled' && !a.offers && b && !b.offers, JSON.stringify([a, b]))
  })
  await check('Two Door Cinema Club: 18:00 is not called the start, in the markup or on the page', async () => {
    const r = await open(eventPath(EVENTS.twoDoor)), m = eventMarkup(r.html), text = r.html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ')
    expect(m?.startDate === ukDay(EVENTS.twoDoor.start_date) && !m.doorTime && m.offers && !m.offers.availability, JSON.stringify(m))
    expect(/Listed time/.test(text) && text.includes('18:00') && !/start(s| time)?:?\s*(at )?(18:00|6pm)/i.test(`${r.title} ${text}`), 'the page calls 18:00 the start')
  })
  await check('doors and a later start in the text: both given', async () => {
    const m = await of('doorsInText'); expect(m?.startDate === EVENTS.doorsInText.start_date && Date.parse(m.doorTime) === Date.parse(m.startDate) - 3_600_000, JSON.stringify(m))
  })
  await check('artist page dates carry no start time, because its rows do not say what the time is', async () => {
    const { html } = await open('/artists/the-fixture-players'); const dates = [...html.matchAll(/"startDate":"([^"]*)"/g)].map(m => m[1])
    expect(dates.length > 2 && dates.every(d => /^\d{4}-\d\d-\d\d$/.test(d)), dates.join(' '))
  })
  await check('merged into a cancelled listing: sold as normal if sellers list it; no claim either way if nobody does', async () => {
    const a = await of('relisted'), b = await of('offCopy'); expect(a?.eventStatus === S + 'EventScheduled' && a.offers && b === null, JSON.stringify([a, b]))
  })
  await check('organiser event: their name, and tickets while some are left', async () => {
    const m = await of('own'); expect(m?.organizer?.name === 'Fixture Promotions' && m.offers?.availability === S + 'InStock', JSON.stringify(m))
  })
}

async function pages() {
  console.log('\nPublic pages: open, indexable, own canonical address, a heading')
  for (const [name, p, text] of [
    ['homepage', '/'], ['events list', '/events', 'Fixture Musical'], ['this week', '/this-week'], ['on sale this week', '/on-sale-this-week'], ['west end', '/west-end'], ['news list', '/news', 'The Fixture Players announce'], ['artists list', '/artists'], ['advertise', '/advertise'], ['sell tickets', '/sell-tickets'],
    ['city page', '/cities/Derby', 'Fixture'], ['city this week', '/cities/Derby/this-week'], ['venue page', '/venues/fixture-hall-derby', 'Fixture Musical'], ['artist page', '/artists/the-fixture-players', 'Fixture Hall'],
    ['event page', eventPath(EVENTS.compared), 'Fixture Hall'], ['organiser event page', eventPath(EVENTS.own), 'Fixture Hall'], ['news story', '/news/fixture-players-announce-tour', 'Fixture Hall'],
  ]) await check(`${name} ${p}`, async () => {
    const r = await open(p)
    expect(r.status === 200, `status ${r.status}`)
    expect(!r.noindex, 'page is marked noindex')
    expect((r.canonical ?? '').replace(/\/$/, '') === (LIVE + p).replace(/\/$/, ''), `canonical is ${r.canonical}`)
    expect(/<h1[\s>]/.test(r.html), 'no <h1>')
    expect(!text || r.html.includes(text), `"${text}" is not on the page`)
    expect(!/>\s*(undefined|NaN|Invalid Date|\[object Object\])\s*</.test(r.html), 'undefined / NaN / Invalid Date shown')
  })

  console.log('\nEvent identity')
  await check('matinee and evening are two pages with their own times', async () => {
    const [m, e] = [await open(eventPath(EVENTS.matinee)), await open(eventPath(EVENTS.evening))]
    expect(m.status === 200 && e.status === 200, `status ${m.status} / ${e.status}`)
    expect(m.canonical === LIVE + eventPath(EVENTS.matinee) && e.canonical === LIVE + eventPath(EVENTS.evening), 'one points at the other')
    expect(m.html.includes('14:30') && e.html.includes('19:30'), 'start time missing')
  })
  await check('event page has Event structured data that matches the show', async () => {
    const r = await open(eventPath(EVENTS.compared))
    const ld = [...r.html.matchAll(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs)].flatMap(m => JSON.parse(m[1]))
    const e = ld.flatMap(x => x['@graph'] ?? [x]).find(x => /Event/.test(x['@type']))
    expect(e, 'no Event in the structured data')
    expect(e.startDate === ukDay(EVENTS.compared.start_date), `startDate ${e.startDate}`)
    expect(e.location?.name === 'Fixture Hall', `venue ${e.location?.name}`)
  })
  await check('package duplicate stays out of search and points at the main show', async () => {
    const r = await open(eventPath(EVENTS.duplicate))
    expect(r.status === 200 && r.noindex && r.canonical === LIVE + eventPath(EVENTS.compared), `status ${r.status}, noindex ${r.noindex}, canonical ${r.canonical}`)
  })
  await check('merged copy redirects permanently to the kept show', async () => {
    const r = await open(eventPath(EVENTS.merged))
    expect(r.status === 308 && r.location?.endsWith(eventPath(EVENTS.compared)), `status ${r.status} to ${r.location}`)
  })
  for (const [k, to] of [['chainOld', 'compared'], ['hiddenTwin', 'compared'], ['copyMain', 'copyKept'], ['ringB', 'ringA']]) await check(`${k}: one permanent redirect, straight to the page that opens`, async () => {
    const r = await open(eventPath(EVENTS[k])), end = await open(eventPath(EVENTS[to]))
    expect(r.status === 308 && r.location?.endsWith(eventPath(EVENTS[to])) && end.status === 200, `status ${r.status} to ${r.location}, then ${end.status}`)
  })
  await check('a grouped copy whose main listing was merged back into it is its own, indexable page', async () => {
    const r = await open(eventPath(EVENTS.copyKept))
    expect(r.status === 200 && !r.noindex && r.canonical === LIVE + eventPath(EVENTS.copyKept), `status ${r.status}, noindex ${r.noindex}, canonical ${r.canonical}`)
  })
  await check('a duplicate names the main listing as canonical and is noindex', async () => {
    const r = await open(eventPath(EVENTS.duplicate)); expect(r.status === 200 && r.noindex && r.canonical === LIVE + eventPath(EVENTS.compared), `status ${r.status}, noindex ${r.noindex}, canonical ${r.canonical}`)
  })
  // The address says neither the date nor the time, and a slot of the same name may be another day, hour or ticket type.
  for (const [what, slug] of [
    ['Twist Museum PEAK slot, other PEAK dates and times left', 'twist-museum-peak-ZZZZZZZZ'], ['Twist Museum STANDARD slot, only PEAK and another STANDARD left', 'twist-museum-standard-ZZZZZZZZ'], ['Twist Museum ticket type no longer sold', 'twist-museum-off-peak-ZZZZZZZZ'],
    ['Chimney Lift slot, other dates and times left', 'the-chimney-lift-at-battersea-power-station-ZZZZZZZZ'], ['an id that never existed', 'twist-museum-peak-00000000'],
    ['a gig, two other towns left', 'fixture-tourers-ZZZZZZZZ'], ['a gig, two nights at one hall left', 'fixture-residents-ZZZZZZZZ'],
  ]) await check(`removed listing is a 404: ${what}`, async () => { const r = await open(`/events/${slug}`); expect(r.status === 404 && !r.location, `status ${r.status} to ${r.location}`) })
  for (const [what, slug, to] of [['merged copy of the same slot', EVENTS.slotCopy.slug, 'runA'], ['the same Ticketmaster listing, renamed', 'twist-museum-peak-DDDDDDDD', 'slotRenamed']]) await check(`recorded equivalent still redirects: ${what}`, async () => {
    const r = await open(`/events/${slug}`), end = await open(eventPath(EVENTS[to])); expect(r.status === 308 && r.location?.endsWith(eventPath(EVENTS[to])) && end.status === 200, `status ${r.status} to ${r.location}, then ${end.status}`)
  })
  await check('other spellings of a city address redirect permanently', async () => {
    for (const [from, to] of [['/cities/derby', '/cities/Derby'], ['/cities/derby/this-week', '/cities/Derby/this-week'], ['/cities/leeds/comedy', '/cities/Leeds/comedy']]) { const r = await open(from); expect(r.status === 308 && r.location?.endsWith(to), `${from}: ${r.status} to ${r.location}`) }
  })
  await check('an unlisted show says "No longer listed", never "cancelled" or "coming soon"', async () => {
    const { html } = await open(eventPath(EVENTS.unlisted)), text = html.replace(/<script[\s\S]*?<\/script>/g, '')
    expect(/No Longer Listed/i.test(text) && !/Event Cancelled|has been cancelled|Coming Soon/i.test(text), 'wrong wording')
  })
  for (const k of ['cancelled', 'unlisted', 'past']) await check(`${k} show opens, is noindex and has no ticket button`, async () => {
    const r = await open(eventPath(EVENTS[k]))
    expect(r.status === 200 && r.noindex, `status ${r.status}, noindex ${r.noindex}`)
    expect(!/href="\/out\/(tm|st|gb|sh|vg|vs)\?/.test(r.html), 'a ticket button is still shown')
    expect(!/Tickets available via Gigsberg|tickets listed now|still available on/i.test(r.html.replace(/<script[\s\S]*?<\/script>/g, '')), 'it says tickets are available')
  })

  console.log('\nGenuine 404s')
  for (const p of ['/events/no-such-fixture-event', '/venues/no-such-fixture-venue', '/artists/no-such-fixture-artist', '/cities/NoSuchCity', '/news/no-such-fixture-story', '/no-such-page', eventPath(EVENTS.parking), eventPath(EVENTS.hiddenAlone), '/partners/00000000-0000-4000-8000-000000000999', '/promoters/no-such-organiser', '/west-end/no-such-show', '/on-sale-this-week/no-such-act'])
    await check(`404 ${p}`, async () => { const r = await open(p); expect(r.status === 404, `status ${r.status}`) })
}

async function crawlerFiles() {
  console.log('\nrobots.txt and sitemap')
  await check('robots.txt allows search engines and names the sitemap', async () => {
    const r = await open('/robots.txt')
    expect(r.status === 200 && r.type.startsWith('text/plain'), `status ${r.status} ${r.type}`)
    expect(/User-Agent: \*\nAllow: \/\n/.test(r.html) && r.html.includes(`Sitemap: ${LIVE}/sitemap.xml`), 'open rule or sitemap line missing')
    expect(r.html.includes('Disallow: /out/') && r.html.includes('Disallow: /admin'), '/out/ or /admin not blocked')
  })
  await check('what the build gives the host: nothing due for a rebuild is a fixed file, the sitemap included', async () => {
    const at = f => JSON.parse(readFileSync(path.join(ROOT, '.next', f), 'utf8'))
    const { staticFiles, prerenders } = at('release-outputs.json'), { routes } = at('prerender-manifest.json')
    const frozen = staticFiles.filter(p => typeof routes[p]?.initialRevalidateSeconds === 'number')
    expect(!frozen.length, `never rebuilt on Vercel: ${frozen.join(', ')}`)
    expect(routes['/feeds/all-pages.xml']?.initialRevalidateSeconds === 86400 && prerenders.includes('/feeds/all-pages.xml'), `the sitemap is not rebuilt daily: ${JSON.stringify(routes['/feeds/all-pages.xml'])}`)
    expect(!routes['/sitemap.xml'] && !staticFiles.includes('/sitemap.xml'), 'something else answers at /sitemap.xml')
  })
  const sitemapPage = await open('/sitemap.xml'), xml = sitemapPage.html
  await check('sitemap opens as XML at its own address and says when it was built', async () => {
    expect(sitemapPage.status === 200 && /^application\/xml/.test(sitemapPage.type) && !sitemapPage.noindex, `${sitemapPage.status} ${sitemapPage.type}`)
    const built = Date.parse(/<!-- built (\S+) -->/.exec(xml)?.[1]); expect(Date.now() - built < 3_600_000, `built: ${built}`)
  })
  const urls = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1])
  await check('sitemap lists the live pages, once each, on the live domain', async () => {
    for (const p of ['', '/events', '/cities/Derby', '/venues/fixture-hall-derby', '/artists/the-fixture-players', '/news/fixture-players-announce-tour', eventPath(EVENTS.compared), eventPath(EVENTS.matinee), eventPath(EVENTS.evening), eventPath(EVENTS.own)]) expect(urls.includes(LIVE + p), `missing ${p || '/'}`)
    expect(new Set(urls).size === urls.length, 'duplicate addresses')
    expect(urls.every(u => u.startsWith(LIVE)), 'an address on another domain')
  })
  await check('sitemap leaves out cancelled, postponed, past, merged, hidden and duplicate shows', async () => {
    for (const k of ['cancelled', 'postponed', 'vanished', 'unlisted', 'past', 'merged', 'copyMain', 'chainOld', 'hiddenTwin', 'hiddenAlone', 'duplicate']) expect(!urls.includes(LIVE + eventPath(EVENTS[k])), `${k} show is listed`)
  })
  await check('sitemap leaves out add-ons (car park, merch) whose pages answer 404 (BL-07)', async () => {
    expect(!urls.includes(LIVE + eventPath(EVENTS.parking)), 'the car park add-on is listed but its page is a 404')
  })
  await check('sitemap keeps the shows a wrong rule would drop', async () => {
    for (const k of ['copyKept', 'stubhubPriced', 'notOnSale', 'tourDate', 'westEnd0', 'soldOut0', 'runA']) if (k !== 'runA') expect(urls.includes(LIVE + eventPath(EVENTS[k])), `${k} is missing`)
    for (const p of ['/west-end/fixture-phantom-savoy-theatre', '/hot-tickets', '/promoters/fixture-promotions', '/cities/Leeds/comedy']) expect(urls.some(u => u.startsWith(LIVE + p)), `${p} is missing: ${urls.filter(u => u.includes(p.split('/')[1])).join(' ')}`)
  })
  await check('the other way round: every event page that asks to be indexed is in the sitemap', async () => {
    const missing = []
    for (const e of Object.values(EVENTS)) {
      if (OUTAGE_ONLY.test(e.slug)) continue
      const r = await open(eventPath(e)), eligible = r.status === 200 && !r.noindex && r.canonical === LIVE + eventPath(e)
      if (e === EVENTS.postponed) { expect(eligible && !urls.includes(LIVE + eventPath(e)), 'a postponed show: its page may stay in the index, but it is not put forward (deliberate)'); continue }
      if (eligible !== urls.includes(LIVE + eventPath(e))) missing.push(`${e.slug} (${eligible ? 'not listed' : `listed, ${r.status}`})`)
    }
    expect(!missing.length, missing.join('; '))
  })
  await check('EVERY sitemap address opens, is indexable and is its own canonical', async () => {
    const bad = []
    for (const u of urls.filter(u => !OUTAGE_ONLY.test(u))) {
      const p = u.slice(LIVE.length) || '/', r = await open(p.replaceAll('&amp;', '&'))
      if (r.status !== 200 || r.noindex || (r.canonical ?? '').replace(/\/$/, '') !== u.replace(/\/$/, '')) bad.push(`${p}: ${r.status}${r.noindex ? ' noindex' : ''}, canonical ${r.canonical}`)
    }
    expect(!bad.length, `${bad.length} of ${urls.length}: ${bad.slice(0, 8).join('; ')}`)
  })
}

async function sellerLinks() {
  console.log('\nSeller links (redirects are read, never followed)')
  const { html } = await open(eventPath(EVENTS.compared))
  const links = [...html.matchAll(/href="(\/out\/(\w+)\?[^"]*)"/g)].map(m => ({ provider: m[2], href: m[1].replaceAll('&amp;', '&') }))
  await check('every seller of the show has a button', async () => { for (const p of ['tm', 'st', 'gb', 'sh']) expect(links.some(l => l.provider === p), `no ${p} button`) })
  await check('no affiliate tracking address is in the page', async () => expect(!/evyy\.net|awin1\.com|prf\.hn|sjv\.io/.test(html), 'a tracking address is in the HTML'))
  const expectHost = { tm: 'ticketmaster.co.uk', st: 'seetickets.com', gb: 'gigsberg.com', sh: 'stubhub.co.uk' }
  for (const [p, host] of Object.entries(expectHost)) await check(`${p}: a crawler is sent to the plain ${host} page`, async () => {
    const r = await open(links.find(l => l.provider === p).href, { headers: { 'user-agent': 'Googlebot/2.1' } })
    expect(r.status === 302 && new URL(r.location).hostname.endsWith(host), `status ${r.status} to ${r.location}`)
  })
  for (const [p, re] of [['tm', /evyy\.net/], ['st', /awin1\.com/]]) await check(`${p}: a marked visitor click is sent through our affiliate link`, async () => {
    const r = await open(`${links.find(l => l.provider === p).href}&h=1`)
    expect(r.status === 302 && re.test(r.location), `status ${r.status} to ${r.location}`)
  })
  await check('the hop refuses an address that is not the seller', async () => {
    const r = await open(`/out/tm?u=${encodeURIComponent('https://evil.example/')}`)
    expect(r.status === 400 && !r.location, `status ${r.status} to ${r.location}`)
  })
}

async function booking() {
  console.log('\nBooking journey (Stripe and Resend are stand-ins)')
  const post = (p, body, headers = {}) => open(p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
  await check('the event page shows the ticket form and the full price', async () => {
    const r = await open(eventPath(EVENTS.own)); const text = r.html.replaceAll('<!-- -->', '')
    expect(text.includes('id="tickets"') && text.includes('£15') && text.includes('£1.39 booking fee'), 'form, price or booking fee missing')
  })
  await check('availability is read live', async () => { const r = await open(`/api/tickets/availability?types=${TICKET.id}`); expect(JSON.parse(r.html).left?.[TICKET.id] === 100, r.html.slice(0, 200)) })
  await check('a bad email or too many tickets is refused before any payment', async () => {
    const a = await post('/api/tickets/checkout', { ticketTypeId: TICKET.id, name: 'Test Buyer', email: 'nope', quantity: 1 }), b = await post('/api/tickets/checkout', { ticketTypeId: TICKET.id, name: 'Test Buyer', email: 'buyer@example.com', quantity: 7 })
    expect(a.status === 400 && b.status === 409 && fx.db.stripe.length === 0, `status ${a.status} / ${b.status}, payment pages opened: ${fx.db.stripe.length}`)
  })
  await check('checkout holds 2 tickets and opens Stripe for the right amount on the organiser account', async () => {
    const r = await post('/api/tickets/checkout', { ticketTypeId: TICKET.id, name: 'Test Buyer', email: 'buyer@example.com', quantity: 2 })
    expect(r.status === 200 && JSON.parse(r.html).url?.startsWith('https://checkout.stripe.com/'), `status ${r.status} ${r.html.slice(0, 200)}`)
    const s = fx.db.stripe[0], p = s.params
    expect(s.account === 'acct_fixture' && s.idempotencyKey === `tsf-order-${ORDER_ID}`, `account ${s.account}, key ${s.idempotencyKey}`)
    expect(p['line_items[0][price_data][unit_amount]'] === '1500' && p['line_items[1][price_data][unit_amount]'] === '139' && p['line_items[0][quantity]'] === '2' && p['payment_intent_data[application_fee_amount]'] === '278', JSON.stringify(p))
    expect(TICKET.sold === 2 && fx.db.tables.tickets.length === 0, 'tickets issued before payment, or not held')
  })
  const paid = JSON.stringify({ type: 'checkout.session.completed', account: 'acct_fixture', data: { object: { id: 'cs_test_fixture', payment_status: 'paid', payment_intent: 'pi_fixture', client_reference_id: ORDER_ID, metadata: { kind: 'ticket_order', order_id: ORDER_ID } } } })
  const sign = secret => { const t = Math.floor(Date.now() / 1000); return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${paid}`).digest('hex')}` }
  await check('a payment message with a wrong signature issues nothing', async () => {
    const r = await post('/api/stripe/tickets-webhook', paid, { 'stripe-signature': sign('wrong') })
    expect(r.status === 400 && fx.db.tables.tickets.length === 0, `status ${r.status}, tickets ${fx.db.tables.tickets.length}`)
  })
  await check('payment issues 2 tickets and one buyer email, even when Stripe says it twice', async () => {
    for (let i = 0; i < 2; i++) { const r = await post('/api/stripe/tickets-webhook', paid, { 'stripe-signature': sign(WEBHOOK_SECRET) }); expect(r.status === 200, `status ${r.status} ${r.html}`) }
    const toBuyer = fx.db.emails.filter(m => [].concat(m.to).includes('buyer@example.com'))
    expect(fx.db.tables.tickets.length === 2 && toBuyer.length === 1, `tickets ${fx.db.tables.tickets.length}, buyer emails ${toBuyer.length}`)
  })
  await check('the buyer’s ticket page needs the private token', async () => {
    const good = await open(`/tickets/${ORDER_ID}?t=${ORDER_TOKEN}`), bad = await open(`/tickets/${ORDER_ID}?t=${'b'.repeat(32)}`)
    expect(good.html.includes('Fixture Night at the Hall') && good.html.includes('<svg') && good.noindex, 'tickets not shown')
    expect(bad.html.includes('Tickets not found') && !bad.html.includes('buyer@example.com'), 'shown without the token')
  })
}

async function rulesStillApply() {
  console.log('\nPages that should stay out of search')
  for (const [name, p] of [['venue with nothing on', '/venues/quiet-hall-derby'], ['artist with no dates', '/artists/the-resting-band'], ['city category with too few shows', '/cities/Derby/family']])
    await check(`${name} opens and is noindex ${p}`, async () => { const r = await open(p); expect(r.status === 200 && r.noindex, `status ${r.status}, noindex ${r.noindex}`) })
  await check('a venue list page past the last one is an empty page, not an error', async () => { const r = await open('/venues/fixture-hall-derby?page=9'); expect(r.status === 200, `status ${r.status}`) })
}

// Each page is opened for the first time while one table fails, then again with the database back. `tables` are the
// lookups that decide whether it exists, is indexed or looks empty.
const OUTAGES = [
  ['event page (BL-01)', eventPath(EVENTS.tourDate), ['events', 'listed_events_with_venue:head', 'events:multiple', 'events:schema', 'event_artists', 'event_canonical_map', 'event_canonical_map:multiple', 'listing_hides', 'listed_events_with_venue'], 'Fixture Hall'],
  ['event page priced from the catalogue', eventPath(EVENTS.cataloguePrice), ['see_tickets_catalogue_events'], 'Fixture Priced Gig'],
  ['artist page', '/artists/the-outage-band', ['artists', 'artists:multiple', 'artists:schema', 'event_artists', 'tours', 'event_canonical_map'], 'Outage Hall'],
  ['venue page', '/venues/outage-hall-leeds', ['venues', 'venues:multiple', 'venues:schema', 'listed_events_with_venue', 'listed_events_with_venue:range'], 'Outage Comedy Night 1'],
  ['city page', '/cities/Leeds', ['venues', 'events', 'listed_events_with_venue'], 'Outage Comedy Night'],
  ['city this week', '/cities/Leeds/this-week', ['listed_events_with_venue'], 'Outage Comedy Night 1'],
  ['city this weekend', '/cities/Leeds/this-weekend', ['listed_events_with_venue', 'listed_events_with_venue:reset'], 'Outage Weekend Gig'],
  ['city tonight', '/cities/Leeds/tonight', ['listed_events_with_venue'], 'Leeds'],
  ['city category page', '/cities/Leeds/comedy', ['listed_events_with_venue', 'event_canonical_map', 'listing_hides'], 'Outage Comedy Night 10'],
  ['partner page', `/partners/${site.PARTNER.id}`, ['local_businesses', 'local_businesses:multiple'], 'Fixture Kitchen'],
  ['promoter page', '/promoters/fixture-promotions', ['organisers', 'organisers:schema', 'events', 'event_canonical_map'], 'Fixture Night at the Hall'],
  ['on sale page', '/on-sale-this-week/the-outage-band', ['listed_events_with_venue', 'artists'], 'Fixture Arena 5'],
  ['news story (BL-02)', '/news/fixture-outage-story', ['news_stories', 'news_stories:multiple', 'news_stories:schema', 'events:head', 'listed_events_with_venue'], 'Fixture Hall'],
]

async function databaseTrouble() {
  console.log('\nTemporary database errors: a 5xx while it lasts, the right page straight after')
  for (const [name, p, tables, text] of OUTAGES) await check(`${name} ${p}: ${tables.join(', ')}`, async () => {
    const bad = []
    for (const table of tables) {
      await setFailing([table]); const down = await open(p)
      if (down.status < 500) bad.push(`${table} down: ${down.status}${down.noindex ? ' noindex' : ''}`)
    }
    await setFailing([]); const up = await open(p)
    if (up.status !== 200 || up.noindex || !up.html.includes(text)) bad.push(`database back: ${up.status}${up.noindex ? ' noindex' : ''}${up.html.includes(text) ? '' : `, "${text}" missing`}`)
    expect(!bad.length, bad.join('; '))
  })
  await check('a West End show is never a 404 because of an outage (its list is held for 3 hours, then it is an error)', async () => {
    const p = '/west-end/fixture-phantom-savoy-theatre'
    await setFailing(['*']); const down = await open(p); await setFailing([]); const up = await open(p), none = await open('/west-end/not-a-show')
    expect(down.status !== 404 && !(down.status === 200 && down.noindex) && up.status === 200 && !up.noindex && up.html.includes('Fixture Phantom') && none.status === 404, `during: ${down.status}, after: ${up.status}, made up: ${none.status}`)
  })
  await check('a page that does not exist is a 5xx during an outage and a 404 after it', async () => {
    const paths = ['/events/never-was-a-show-AbCd1234', '/venues/never-was-a-venue', '/artists/never-was-an-artist', '/news/never-was-a-story']
    await setFailing(['*']); const down = []; for (const p of paths) down.push((await open(p)).status)
    await setFailing([]); const up = []; for (const p of paths) up.push((await open(p)).status)
    expect(down.every(s => s >= 500) && up.every(s => s === 404), `during: ${down}, after: ${up}`)
  })

  console.log('\nLast good copy: cached pages while the database is down')
  const cached = [['/events/the-fixture-players-derby', 'Fixture Hall'], ['/venues/fixture-hall-derby', 'Fixture Musical'], ['/artists/the-fixture-players', 'Fixture Hall'], ['/cities/Derby', 'Fixture'], ['/hot-tickets', 'Fixture Sellout'], ['/gigsberg', 'Fixture Sellout'], ['/west-end', 'Fixture Phantom']]
  const look = async () => { const bad = []; for (const [p, text] of cached) { const r = await open(p); if (r.status !== 200 || r.noindex || !r.html.includes(text)) bad.push(`${p}: ${r.status}${r.noindex ? ' noindex' : ''}`) } return bad }
  // The scheduled jobs mark changed pages for a refresh; the database then fails before anyone has visited them.
  await check('a job refreshes cached pages, then the database fails: the old pages stay up, then show the new data', async () => {
    const job = async p => { const r = await open(p, { headers: { authorization: `Bearer ${CRON_SECRET}` } }); expect(r.status === 200, `${p}: ${r.status} ${r.html.slice(0, 200)}`) }
    const pages = [...cached.filter(([p]) => !/hot|gigs|west/.test(p)), ['/cities/Derby/this-weekend', 'Derby']], NEW = 'Fixture Encore Night'
    const at = async want => { const bad = []; for (const [p, text] of pages) { const r = await open(p); const isNew = r.html.includes(NEW); if (r.status !== 200 || r.noindex || !r.html.includes(text) || (want !== undefined && isNew !== want)) bad.push(`${p}: ${r.status}${r.noindex ? ' noindex' : ''}${want !== undefined && isNew !== want ? (isNew ? ' new data already' : ' still the old data') : ''}`) } return bad }
    const before = await at(false); expect(!before.length, `before: ${before.join('; ')}`)
    site.addEncore(fx.db, NEW)
    // A listing hidden since the sitemap was built: its lookup has no date in it, so an old reply could be reused.
    fx.db.tables.listing_hides.push({ event_id: EVENTS.evening.id, reason: 'Hidden while the checks ran' })
    const inMap = async p => (await open('/sitemap.xml')).html.includes(`${LIVE}${p}<`)
    expect(await inMap(eventPath(EVENTS.evening)) && !await inMap('/events/fixture-encore-night'), 'sitemap before')
    await job('/api/cron/refresh-listings')
    await setFailing(['*']); await job('/api/cron/refresh-city-pages')
    const builtAt = async () => /<!-- built (\S+) -->/.exec((await open('/sitemap.xml')).html)?.[1]
    expect((await open('/sitemap.xml')).status === 200 && await inMap(eventPath(EVENTS.evening)), 'the sitemap went down with the database')
    const builtBefore = await builtAt(); await new Promise(r => setTimeout(r, 3000))
    expect(builtBefore && await builtAt() === builtBefore, 'a failed rebuild replaced the last good sitemap')
    const first = await at(false); await new Promise(r => setTimeout(r, 4000)); const second = await at(false)
    await setFailing([]); await at(); let after = []
    for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 2000)); after = await at(true); if (!await inMap('/events/fixture-encore-night') || await inMap(eventPath(EVENTS.evening))) after.push('/sitemap.xml still has the old list'); if (await builtAt() === builtBefore) after.push('/sitemap.xml still has the old build time'); if (!after.length) break }
    expect(!first.length && !second.length && !after.length, `outage: ${first.join('; ')} / ${second.join('; ')}; back: ${after.join('; ')}`)
  })
  await check('weekly refresh due during an outage: the old page stays up, then refreshes', async () => {
    const before = await look(); expect(!before.length, `before: ${before}`)
    await setFailing(['*']); server.kill('SIGUSR2')
    const first = await look(); await new Promise(r => setTimeout(r, 6000)); const second = await look()
    await setFailing([]); const third = await look(); await new Promise(r => setTimeout(r, 4000)); const fourth = await look()
    expect(!first.length && !second.length && !third.length && !fourth.length, `outage: ${first} / ${second}; back: ${third} / ${fourth}`)
    expect(/ISR|refresh|DbUnavailable|\[db\]/.test(serverLog), 'the refresh was never tried, so this proved nothing')
  })
}

const run = (args, opts = {}) => new Promise(resolve => { const p = spawn(process.execPath, [next, ...args], { cwd: ROOT, env, stdio: 'inherit', ...opts }); p.on('close', resolve) })
let code = 1
try {
  if (!process.argv.includes('--no-build') || !existsSync(MARK)) {
    console.log('Building against fixture data...')
    rmSync(path.join(ROOT, '.next/cache/fetch-cache'), { recursive: true, force: true })   // replies kept from an earlier run
    if (await run(['build']) !== 0) throw new Error('the build failed')
    writeFileSync(MARK, 'Built against fixture data by tests/release/smoke.mjs. Never deploy this folder.\n')
  }
  server = spawn(process.execPath, [next, 'start', '-p', String(PORT), '-H', '127.0.0.1'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const s of [server.stdout, server.stderr]) s.on('data', d => { serverLog += d })
  for (let i = 0; ; i++) {
    if (await fetch(`${BASE}/robots.txt`).then(r => r.ok, () => false)) break
    if (i > 60 || server.exitCode !== null) throw new Error(`the site did not start\n${serverLog.slice(-2000)}`)
    await new Promise(r => setTimeout(r, 500))
  }
  await pages(); await structuredData(); await crawlerFiles(); await sellerLinks(); await booking(); await rulesStillApply(); await databaseTrouble()
  console.log('\nThe checks themselves')
  await check('the stand-in database understood every query', async () => expect(fx.db.unsupported.length === 0, [...new Set(fx.db.unsupported)].slice(0, 8).join('\n        ')))
  await check('nothing tried to reach an outside service', async () => expect(fx.db.blocked.length === 0, [...new Set(fx.db.blocked)].join(', ')))
  const failed = results.filter(r => !r.ok)
  console.log(`\nSmoke: ${results.length - failed.length} passed, ${failed.length} failed`)
  code = failed.length ? 1 : 0
} catch (err) { console.error(`Smoke check stopped: ${err.message}`) }
server?.kill()
if (code && serverLog) writeFileSync(path.join(ROOT, '.next/release-smoke-server.log'), serverLog)
await fx.close()
process.exit(code)
