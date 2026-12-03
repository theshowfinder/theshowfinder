import { NextResponse } from 'next/server'
import { CITIES } from '@/lib/cities'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateSubmission, autoApproveCheck, MAX_SUBMISSIONS_PER_DAY, type BoostChoice } from '@/lib/organiserEvents'
import { dashboardUrl } from '@/lib/organiserDashboard'
import { getOrCreateOrganiser, publishSubmission, createOrganiserCheckout, startDateIso, emailOrganiser, boostLink, doorLink, payoutsLink, promoterActive, placeListing, SITE } from '@/lib/organiserPublish'
import { resend, FROM_EMAIL } from '@/lib/resend'
import { adminAlertRecipients } from '@/lib/adminAlertRecipients'
import { alertAdmin } from '@/lib/adminAlert'
import { safeFetch } from '@/lib/safeFetch'
import { parseExtraDates, shiftIsoByDates } from '@/lib/repeatDates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const str = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v : '')

// "List your event": save the organiser and the event; publish it now when nothing looks off (else it waits
// for a one-tap check on /admin/event-submissions); open Stripe when they chose a Boost or the Promoter plan.
export async function POST(request: Request) {
  try {
    const form = await request.formData()
    // Bots fill every field, people never see this one; and nobody fills the form in under 4 seconds.
    if (str(form.get('company_url'))) return NextResponse.json({ ok: true, live: false })
    const startedAt = Number(str(form.get('started_at')))
    if (Number.isFinite(startedAt) && startedAt > 0 && Date.now() - startedAt < 4000) return NextResponse.json({ error: 'Please check the form and try again.' }, { status: 400 })

    const input = {
      organiserName: str(form.get('organiser_name')), email: str(form.get('email')), website: str(form.get('website')),
      title: str(form.get('title')), category: str(form.get('category')), date: str(form.get('date')), time: str(form.get('time')),
      venueName: str(form.get('venue_name')), city: str(form.get('city')), postcode: str(form.get('postcode')),
      ticketUrl: str(form.get('ticket_url')), priceFrom: str(form.get('price_from')), description: str(form.get('description')),
      ticketing: str(form.get('ticketing')), freeCapacity: str(form.get('free_capacity')),
      paidPrice: str(form.get('paid_price')), paidCapacity: str(form.get('paid_capacity')),
      ticketPlan: (() => { try { const j = JSON.parse(str(form.get('ticket_plan')) || 'null'); return j && typeof j === 'object' ? j : null } catch { return null } })(),
    }
    const checked = validateSubmission(input, CITIES.map(c => c.name))
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
    const s = checked.value
    // Repeat dates: each is checked like the first (not in the past, not too far ahead) and becomes its own listing.
    const extras = parseExtraDates(str(form.get('extra_dates')), s.date, s.time)
    for (const x of extras) {
      const c = validateSubmission({ ...input, date: x.date, time: x.time }, CITIES.map(c => c.name))
      if (!c.ok) return NextResponse.json({ error: `${x.date.split('-').reverse().join('/')}: ${c.error}` }, { status: 400 })
    }
    const boostAsked = str(form.get('boost')) as BoostChoice
    const boost: BoostChoice = boostAsked === 'boost' || boostAsked === 'promoter' ? boostAsked : 'none'
    if (str(form.get('terms')) !== 'yes') return NextResponse.json({ error: 'Please confirm the listing terms.' }, { status: 400 })

    const db = createAdminClient()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const loose = db as any
    const organiser = await getOrCreateOrganiser(db, s)
    // Someone we emailed about selling tickets has listed: mark them so they get no more outreach emails.
    await loose.from('organiser_prospects').update({ status: 'listed' }).ilike('email', s.email.trim().replace(/[%_\\]/g, '\\$&')).in('status', ['new', 'approved', 'contacted', 'followed_up', 'replied'])
      .then(({ error }: { error: { message: string } | null }) => { if (error) console.error('[list-your-event] prospect update failed', error.message) })

    const since = new Date(Date.now() - 86_400_000).toISOString()
    const { count } = await loose.from('event_submissions').select('id', { count: 'exact', head: true }).eq('organiser_id', organiser.id).gte('created_at', since)
    if ((count ?? 0) + extras.length >= MAX_SUBMISSIONS_PER_DAY) return NextResponse.json({ error: 'That is a lot of events for one day. Email hello@theshowfinder.com and we will add the rest for you.' }, { status: 429 })

    let imageUrl: string | null = null
    const image = form.get('image')
    if (image instanceof File && image.size > 0) {
      if (!IMAGE_TYPES.has(image.type) || image.size > MAX_IMAGE_BYTES) return NextResponse.json({ error: 'The photo must be a JPG, PNG or WebP up to 5MB.' }, { status: 400 })
      const path = `${organiser.id}/${Date.now()}.${image.type === 'image/png' ? 'png' : image.type === 'image/webp' ? 'webp' : 'jpg'}`
      const { error: upErr } = await db.storage.from('event-images').upload(path, image, { contentType: image.type, upsert: false, cacheControl: '31536000' })
      if (upErr) return NextResponse.json({ error: 'The photo could not be saved. Please try a smaller one, or leave it out.' }, { status: 500 })
      imageUrl = db.storage.from('event-images').getPublicUrl(path).data.publicUrl
    }
    // A picture from their own event page ("paste your link"): copied to our storage, never hot-linked. Skipped quietly if it fails.
    const importedImage = str(form.get('image_url')).trim()
    if (!imageUrl && importedImage) {
      const pic = await safeFetch(importedImage, { maxBytes: MAX_IMAGE_BYTES, accept: 'image/png,image/jpeg,image/webp' })
      const type = 'error' in pic ? '' : pic.contentType.split(';')[0].trim().toLowerCase()
      if (!('error' in pic) && IMAGE_TYPES.has(type)) {
        const path = `${organiser.id}/${Date.now()}-import.${type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg'}`
        const { error: upErr } = await db.storage.from('event-images').upload(path, pic.body, { contentType: type, upsert: false, cacheControl: '31536000' })
        if (!upErr) imageUrl = db.storage.from('event-images').getPublicUrl(path).data.publicUrl
      }
    }

    // Launch offer (Chris, 1 Dec 2026): an organiser's first event with us is boosted free. If they picked the paid
    // Boost on their first event they are not charged for it.
    const { count: earlier } = await loose.from('event_submissions').select('id', { count: 'exact', head: true }).eq('organiser_id', organiser.id)
    const firstFree = (earlier ?? 0) === 0 && boost !== 'promoter' && !promoterActive(organiser)

    // Any UK town can list. It shows on the nearest of our city pages (Ilkeston -> Derby/Nottingham) when one is in reach.
    const place = await placeListing(s.city, s.postcode, CITIES.map(c => c.name))
    const baseCheck = autoApproveCheck(s)
    // An organiser's first paid-ticket event is always checked by a person before it goes on sale.
    const check = s.paidPricePence && !organiser.paid_tickets_approved && baseCheck.approve
      ? { approve: false, reason: 'First paid-ticket event from this organiser: check it is real before it goes on sale' }
      : baseCheck
    const seriesId = extras.length ? crypto.randomUUID() : null
    const row = {
      organiser_id: organiser.id, title: s.title, category: s.category, venue_name: s.venueName,
      city: place.city, town: s.city, postcode: s.postcode, ticket_url: s.ticketUrl, free_capacity: s.freeCapacity, paid_price_pence: s.paidPricePence, paid_capacity: s.paidCapacity, price_from: s.priceFrom, description: s.description,
      image_url: imageUrl, review_reason: check.reason, ...(seriesId ? { series_id: seriesId } : {}),
    }
    const { data: sub, error } = await loose.from('event_submissions').insert({
      ...row, start_date: startDateIso(s), ticket_plan: s.ticketPlan, boost: firstFree ? 'first_free' : boost === 'none' ? null : boost,
    }).select('id, manage_token').single()
    if (error || !sub) throw new Error(`could not save the event: ${error?.message}`)
    // The other dates: same listing, its own date; each ticket type's "on sale until" moves with its date.
    const extraIds: string[] = []
    if (extras.length) {
      const { data: more, error: moreErr } = await loose.from('event_submissions').insert(extras.map(x => ({
        ...row, start_date: startDateIso(x),
        ticket_plan: s.ticketPlan ? { ...s.ticketPlan, types: s.ticketPlan.types.map(t => ({ ...t, sales_end: shiftIsoByDates(t.sales_end, s.date, x.date) })) } : null,
      }))).select('id, start_date').order('start_date')
      if (moreErr) throw new Error(`could not save the other dates: ${moreErr.message}`)
      extraIds.push(...((more ?? []) as { id: string }[]).map(m => m.id))
    }

    let slug: string | null = null
    const extraSlugs: string[] = []
    if (check.approve) {
      slug = await publishSubmission(db, sub.id)
      for (const id of extraIds) { const x = await publishSubmission(db, id); if (x) extraSlugs.push(x) }
      await alertAdmin(`New event live: ${s.title} (${place.city})`, [
        `${s.organiserName} (${s.email}) listed "${s.title}" at ${s.venueName}, ${s.city} on ${s.date} ${s.time}${extras.length ? `, plus ${extras.length} more date${extras.length === 1 ? '' : 's'}` : ''}. It passed the checks and is live now.`,
        `Tickets: ${s.ticketUrl ? `their own link (${s.ticketUrl})` : s.paidPricePence ? `${s.paidCapacity} paid at £${(s.paidPricePence / 100).toFixed(2)} through us` : `${s.freeCapacity} free through us`}`,
        firstFree ? 'Their first event with us, so it is boosted free (launch offer).' : null,
        boost !== 'none' && !firstFree ? `They chose: ${boost === 'boost' ? 'Boost £9.95' : 'Promoter plan £19.95/month'} (you'll get another email if they pay).` : null,
        '', `See it: ${SITE}/events/${slug}`, `All listings: ${SITE}/admin/event-submissions`,
      ], { replyTo: s.email })
    } else {
      // Needs a look: tell Chris (one email per submission, with the reason).
      await resend.emails.send({
        from: FROM_EMAIL, to: adminAlertRecipients(), subject: `ShowFinder: Needs your OK: ${s.title}${extras.length ? ` (${extras.length + 1} dates)` : ''}`,
        text: `${s.organiserName} (${s.email}) listed "${s.title}" at ${s.venueName}, ${s.city} (${s.postcode}, shows on ${place.city}) on ${s.date} ${s.time}.\nWhy it needs a look: ${check.reason}\nTicket link: ${s.ticketUrl ?? (s.paidPricePence ? `none (${s.paidCapacity} paid tickets at £${(s.paidPricePence / 100).toFixed(2)} through us)` : `none (${s.freeCapacity} free tickets through us)`)}\n\nApprove or reject (one tap): ${SITE}/admin/event-submissions`,
      }).catch(err => console.error('[list-your-event] admin email failed', err))
    }

    const live = slug ? `${SITE}/events/${slug}` : null
    await emailOrganiser(s.email, live ? `Your event is live: ${s.title}` : `We've got your event: ${s.title}`, [
      `Hi ${s.organiserName},`,
      live ? `Thanks for listing "${s.title}" on TheShowFinder. It's live now: ${live}` : `Thanks for listing "${s.title}" on TheShowFinder${extras.length ? ` (all ${extras.length + 1} dates)` : ''}. We'll check it and it will usually be live within a day.`,
      live && extraSlugs.length ? `Your other dates are live too:\n${extraSlugs.map(x => `${SITE}/events/${x}`).join('\n')}` : '',
      place.nearOf
        ? `It shows on our ${place.city} page (the nearest of our city pages to ${place.nearOf}), the venue page and in search${s.freeCapacity || s.paidPricePence ? '' : ', with a button straight to your ticket page'}.`
        : `Every listing shows on your city page, the venue page and in search${s.freeCapacity || s.paidPricePence ? '' : ', with a button straight to your ticket page'}.`,
      firstFree
        ? `As it's your first event with us, we've boosted it free: it's featured at the top of your city page, in "This weekend", our social posts and the weekly email, right up to the night.`
        : '',
      !firstFree && boost === 'none' && !promoterActive(organiser)
        ? `Want more people to see it? Boost it for £9.95 and it's featured at the top of your city page, in "This weekend", our social posts and the weekly email, right up to the night: ${boostLink(sub.id, sub.manage_token)}`
        : '',
      s.paidPricePence
        ? `Selling tickets through TheShowFinder: set up your payouts with Stripe (takes about 5 minutes: your details and the bank account the money goes to). Your tickets go on sale as soon as that's done${live ? '' : ' and we have checked your listing'}: ${payoutsLink(sub.id, sub.manage_token)}`
        : '',
      s.paidPricePence
        ? `Buyers pay your price plus our booking fee; you get your full ticket price. Stripe pays the money into your bank, usually a few days after each sale (a little longer for your first payouts). On the night, scan tickets at the door with this link (keep it private): ${doorLink(sub.id, sub.manage_token)}`
        : '',
      s.freeCapacity
        ? `Your ${s.freeCapacity} free tickets are claimed on your event page. Each person gets a QR ticket by email. On the night, open this link on your phone to scan tickets at the door and see who's coming (keep it private): ${doorLink(sub.id, sub.manage_token)}`
        : '',
      s.freeCapacity || s.paidPricePence
        ? `Your organiser dashboard, to see sales, add ticket types and discount codes, email your ticket holders and get a ticket button for your website (keep it private): ${dashboardUrl(organiser.id)}`
        : '',
      // Share kit (Chris, 1 Dec 2026): every share brings people (and links) back to the listing.
      live
        ? `Share it: post ${live} on your socials. Here's a ready-made picture to go with it: ${SITE}/api/share-image/${slug}`
        : '',
      live
        ? `All your events in one place, on your own page (it fills up as you list more): ${SITE}/promoters/${organiser.slug}`
        : '',
      live
        ? `Put your upcoming events on your own website, kept up to date for you. Copy this code into your site:\n<iframe src="${SITE}/embed/promoter/${organiser.slug}" width="100%" height="460" style="max-width:420px;border:1px solid #e2e8f0;border-radius:12px" loading="lazy" title="Upcoming events"></iframe>\nOr add our "Featured on TheShowFinder" badge: ${SITE}/badge?city=${encodeURIComponent(place.city)}`
        : '',
      'Any questions, just reply to this email.',
      'Chris, TheShowFinder',
    ].filter(Boolean))

    if (boost !== 'none' && !(boost === 'boost' && (promoterActive(organiser) || firstFree))) {
      const checkoutUrl = await createOrganiserCheckout({ kind: boost, submissionId: sub.id, organiserId: organiser.id, email: s.email, title: s.title, manageToken: sub.manage_token })
      return NextResponse.json({ ok: true, live: !!slug, checkoutUrl })
    }
    return NextResponse.json({ ok: true, live: !!slug, next: `/list-your-event/done?s=${sub.id}&t=${sub.manage_token}` })
  } catch (err) {
    console.error('[list-your-event] failed', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Something went wrong. Please try again.' }, { status: 500 })
  }
}
