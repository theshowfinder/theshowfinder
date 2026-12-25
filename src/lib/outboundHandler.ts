import { createAdminClient } from '@/lib/supabase/admin'
import { isFootballMatch, toStubHubIe } from '@/lib/stubhubDomain'
import { stubhubEventId } from '@/lib/stubhubMoves'
import { AXS_NAME, AXS_TRACKING_LINK, impactDeepLink, impactTrackingLink } from '@/lib/impactCampaigns'
import { decideProviderOutbound, isAllowedDestination, SEE_TICKETS_HOME, type OutProvider } from '@/lib/outboundGuard'

// Shared handler for /out/<provider> (see outboundGuard.ts for the rules).
// Nobody is ever refused except for a link that is not this provider's own site.

const HEADERS = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Robots-Tag': 'noindex, nofollow, noarchive' }

// See Tickets feed links (awin1.com/pclick.php) have no plain See Tickets address in
// them; the catalogue row with that link holds it (raw.merchant_deep_link).
async function seeTicketsPlainPage(feedLink: string): Promise<string> {
  try {
    const { data } = await createAdminClient()
      .from('see_tickets_catalogue_events')
      .select('merchant_deep_link:raw->>merchant_deep_link')
      .eq('url', feedLink)
      .limit(1)
      .maybeSingle() as unknown as { data: { merchant_deep_link: string | null } | null }
    const plain = data?.merchant_deep_link ?? null
    if (plain && isAllowedDestination('st', plain) && /(^|\.)seetickets\.com$/i.test(new URL(plain).hostname)) {
      const url = new URL(plain)
      url.searchParams.delete('aff')
      return url.toString()
    }
  } catch {
    // fall through to the See Tickets home page
  }
  return SEE_TICKETS_HOME
}

// UK football match pages go to stubhub.ie (stubhubDomain.ts): stubhub.co.uk shows only the team page for them. Decided
// here at the click, from the catalogue row's labels, so every StubHub button (event pages, emails, lists) is covered
// and the stored links stay as the catalogue has them. Any failure leaves the link as it was.
async function stubhubFootballToIe(dest: string | null): Promise<string | null> {
  let host = ''
  try { host = dest ? new URL(dest).hostname : '' } catch { return dest }
  if (!/(^|\.)stubhub\.co\.uk$/i.test(host)) return dest
  const id = stubhubEventId(dest)
  if (!id) return dest
  try {
    const { data } = await Promise.race([
      createAdminClient().from('stubhub_catalogue_events').select('name, labels').like('url', `%/event/${id}/%`).limit(1).maybeSingle(),
      new Promise<{ data: null }>(resolve => setTimeout(() => resolve({ data: null }), 800)),
    ]) as { data: { name: string | null; labels: string[] | null } | null }
    return data && isFootballMatch(data.labels, data.name) ? toStubHubIe(dest as string) : dest
  } catch {
    return dest
  }
}

export async function handleOutbound(request: Request, provider: OutProvider): Promise<Response> {
  const url = new URL(request.url)
  const tag = url.searchParams.get('s') ?? undefined
  const human = url.searchParams.get('h') === '1'
  const shared = url.searchParams.get('v') === 's'
  const rawDest = url.searchParams.get('u')
  const dest = provider === 'sh' ? await stubhubFootballToIe(rawDest) : rawDest
  const decision = decideProviderOutbound(provider, request, dest, tag, human, shared)

  let location: string | null = null
  // No destination at all (/out/tm with no ?u=): a bot probing the address, never one of our buttons, which always
  // carry one (25 Dec 2026: every 'dead button' in the facts check was this, from one US crawler with no referrer).
  // Counted as 'empty', so the dead-button alert only counts real buttons pointing somewhere we refuse.
  let outcome: 'invalid' | 'tracked' | 'plain' | 'empty' = rawDest ? 'invalid' : 'empty'
  let reason: string | null = rawDest ? 'bad-destination' : 'no-destination'
  if (decision.kind === 'redirect') {
    location = decision.location
    outcome = decision.tracked ? 'tracked' : 'plain'
    reason = decision.reason
    // AXS: our Impact tracking link (src/lib/impactCampaigns.ts); the API lookup only if that constant is ever emptied.
    if (provider === 'ax' && decision.tracked) {
      const base = AXS_TRACKING_LINK || await impactTrackingLink('axs', AXS_NAME)
      if (base) location = impactDeepLink(base, decision.location, tag)
      else { outcome = 'plain'; reason = 'no-axs-campaign-link' }
    }
  } else if (decision.kind === 'lookup-plain') {
    location = await seeTicketsPlainPage(decision.destination)
    outcome = 'plain'
    reason = decision.reason
  }

  // One structured line per request in the Vercel runtime logs (evt out_tm, out_st,
  // out_gb ...), so any question about this traffic can be answered from real data.
  console.log(JSON.stringify({
    evt: `out_${provider}`,
    outcome,
    reason,
    method: request.method,
    ua: (request.headers.get('user-agent') ?? '').slice(0, 160),
    ref: (request.headers.get('referer') ?? '').slice(0, 120),
    country: request.headers.get('x-vercel-ip-country') ?? undefined,
    human,
    shared,
    tag,
    ...(outcome === 'invalid' || outcome === 'empty' ? { dest: (url.searchParams.get('u') ?? '').slice(0, 200) } : {}),
  }))

  // Durable daily count (outbound_click_daily), so before/after can be shown from our own data. Never delays the
  // visitor by more than 400 ms and never fails the redirect.
  try {
    await Promise.race([
      (createAdminClient() as unknown as { rpc: (f: string, a: Record<string, string | null>) => Promise<unknown> })
        .rpc('bump_outbound_click', { p_provider: provider, p_outcome: outcome, p_reason: reason }),
      new Promise(resolve => setTimeout(resolve, 400)),
    ])
  } catch {
    // counting is best-effort
  }

  if (!location) return new Response(null, { status: 400, headers: HEADERS })
  return new Response(null, { status: 302, headers: { ...HEADERS, Location: asciiLocation(location) } })
}

/**
 * A Location header must be plain ASCII. Feed links can carry an en dash or accents ("death-note-–-the-musical",
 * "björn-again"), which made Headers throw "Cannot convert argument to a ByteString" and the visitor got an error
 * page instead of the seller (7 times in the week to 8 Dec 2026). URL serialisation percent-encodes them, which
 * browsers and sellers read as the same address.
 */
export function asciiLocation(location: string): string {
  try {
    return new URL(location).href
  } catch {
    return encodeURI(location)
  }
}
