// Our Impact campaign tracking links, read from Impact's own API with the account keys already in Vercel
// (IMPACT_ACCOUNT_SID / IMPACT_AUTH_TOKEN), so a programme we join on Impact (AXS, 23 Dec 2026) is tracked without
// anyone copying links by hand. Pure helpers are exported for tests; impactTrackingLink() does the network call.

export interface ImpactCampaign { CampaignId?: string | number; CampaignName?: string; AdvertiserName?: string; TrackingLink?: string; ContractStatus?: string }

/** The tracking link of the active campaign whose advertiser or campaign name matches, or null. Pure. */
export function pickCampaignLink(campaigns: ImpactCampaign[], name: RegExp): string | null {
  const live = campaigns.filter(c => name.test(`${c.AdvertiserName ?? ''} ${c.CampaignName ?? ''}`) && /^https?:\/\//i.test(c.TrackingLink ?? ''))
  const active = live.find(c => /active/i.test(c.ContractStatus ?? '')) ?? live.find(c => !c.ContractStatus)
  return active ? active.TrackingLink!.replace(/^http:/i, 'https:') : null
}

/** An Impact deep link: the campaign's tracking link sending the visitor to `destination`. Pure. */
export function impactDeepLink(trackingLink: string, destination: string, subId?: string): string {
  const url = new URL(trackingLink)
  url.searchParams.set('u', destination)
  if (subId) url.searchParams.set('subId1', subId)
  return url.toString()
}

const cache = new Map<string, { link: string | null; at: number }>()
const DAY = 86_400_000

/** Our tracking link for a programme on Impact (cached a day per server instance; null if not joined or no API). */
export async function impactTrackingLink(key: string, name: RegExp): Promise<string | null> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < (hit.link ? DAY : DAY / 24)) return hit.link
  const sid = (process.env.IMPACT_ACCOUNT_SID ?? '').trim().replace(/^['"]|['"]$/g, '')
  const token = (process.env.IMPACT_AUTH_TOKEN ?? '').trim().replace(/^['"]|['"]$/g, '')
  let link: string | null = null
  if (sid && token) {
    try {
      const res = await fetch(`https://api.impact.com/Mediapartners/${sid}/Campaigns?PageSize=200`, {
        headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), Accept: 'application/json' },
        signal: AbortSignal.timeout(2500),
        cache: 'no-store',
      })
      if (res.ok) link = pickCampaignLink(((await res.json()) as { Campaigns?: ImpactCampaign[] }).Campaigns ?? [], name)
    } catch { /* no link: the visitor still goes to the plain page */ }
  }
  cache.set(key, { link, at: Date.now() })
  return link
}

export const AXS_NAME = /\baxs\b/i
// Our AXS UK tracking link on Impact (partner 8313471, ad 1872308, campaign 22439), from the AXS page's "Copy Link"
// (short link axs-uk.sjv.io/1G0k9B), 23 Dec 2026. Used first; the API lookup is only the fallback.
export const AXS_TRACKING_LINK = 'https://axs-uk.sjv.io/c/8313471/1872308/22439'
