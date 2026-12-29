// Preloaded (NODE_OPTIONS=--import) into the test build and test server. Stripe and Resend calls go to the fixture
// server; every other outside address is refused and recorded. So a release check cannot take a payment, send an
// email, register an affiliate click or touch production, even if a real key were present by mistake.
const real = globalThis.fetch
const fixture = process.env.RELEASE_FIXTURE_URL
globalThis.fetch = async function releaseCheckFetch(input, init) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return real(input, init)
  if (fixture && url.hostname === 'api.stripe.com') return real(`${fixture}/__stripe${url.pathname}`, init)
  if (fixture && url.hostname === 'api.resend.com') return real(`${fixture}/__resend${url.pathname}`, init)
  if (fixture) await real(`${fixture}/__blocked`, { method: 'POST', body: url.origin }).catch(() => {})
  throw new Error(`release check: outside request to ${url.origin} refused`)
}
