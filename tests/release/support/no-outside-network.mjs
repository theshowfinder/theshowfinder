// Preloaded (NODE_OPTIONS=--import) into the test build and test server. Stripe and Resend calls go to the fixture
// server; every other outside address is refused and recorded. So a release check cannot take a payment, send an
// email, register an affiliate click or touch production, even if a real key were present by mistake.
const real = globalThis.fetch

// SIGUSR2 moves Next.js's cache clock on by eight days, so the smoke test can see what happens when a cached page is due
// for its weekly refresh while the database is down. Only the cache's clock moves; `new Date()` stays right.
let ahead = 0
if (process.env.RELEASE_FIXTURE_URL) {
  process.on('SIGUSR2', () => { ahead += 8 * 86_400_000 })
  const now = Date.now.bind(Date), perfNow = performance.now.bind(performance)
  Date.now = () => now() + ahead
  performance.now = () => perfNow() + ahead
}
const fixture = process.env.RELEASE_FIXTURE_URL
globalThis.fetch = async function releaseCheckFetch(input, init) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return real(input, init)
  if (fixture && url.hostname === 'api.stripe.com') return real(`${fixture}/__stripe${url.pathname}`, init)
  if (fixture && url.hostname === 'api.resend.com') return real(`${fixture}/__resend${url.pathname}`, init)
  if (fixture) await real(`${fixture}/__blocked`, { method: 'POST', body: url.origin }).catch(() => {})
  throw new Error(`release check: outside request to ${url.origin} refused`)
}
