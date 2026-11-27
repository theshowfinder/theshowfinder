import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advertEmailProblem, decodeCfEmail, extractEmails, pickEmail, extractCompanyNumbers, extractCompanyNames, normCompanyName, isEmailableCompany, usefulLinks, walkLabel } from './outreachFind.ts'

test('decodes Cloudflare-protected emails', () => {
  // "a@b.co" xor 0x12
  const hex = '12' + [...'a@b.co'].map(c => (c.charCodeAt(0) ^ 0x12).toString(16).padStart(2, '0')).join('')
  assert.equal(decodeCfEmail(hex), 'a@b.co')
})

test('picks the general inbox on the business\'s own domain, the city one for a chain', () => {
  const emails = extractEmails('<a href="mailto:bathbookings@cosyclub.co.uk">x</a> manchesterbookings@cosyclub.co.uk privacy@cosyclub.co.uk logo@2x.png')
  // 27 Nov 2026: a bookings inbox is never chosen for an advertising email, even a branch's own
  assert.equal(pickEmail(emails, 'https://www.cosyclub.co.uk/locations/manchester/', 'Manchester'), null)
  assert.equal(pickEmail(['bath@cosyclub.co.uk', 'manchester@cosyclub.co.uk'], 'https://www.cosyclub.co.uk/locations/manchester/', 'Manchester'), 'manchester@cosyclub.co.uk')
  assert.equal(pickEmail(['jane.smith@gmail.com', 'privacy@rudyspizza.co.uk', 'peterstreet@rudyspizza.co.uk', 'info@rudyspizza.co.uk'], 'https://www.rudyspizza.co.uk/peter-st', 'Manchester'), 'info@rudyspizza.co.uk')
  assert.equal(pickEmail(['someone@gmail.com'], 'https://bar.co.uk', 'Leeds'), null)
  assert.equal(pickEmail([], 'https://bar.co.uk', 'Leeds', 'Bar.Owner@gmail.com'), 'bar.owner@gmail.com')
})

test('reads company numbers and names from footers and privacy pages', () => {
  assert.deepEqual(extractCompanyNumbers('Registered in England and Wales. Company No. 8651758. VAT 123'), ['08651758'])
  assert.deepEqual(extractCompanyNumbers('Registered in Scotland SC123456'), ['SC123456'])
  assert.deepEqual(extractCompanyNames('© 2026 Rudy\'s Pizza Limited. All rights reserved'), ["Rudy's Pizza Limited"])
  assert.deepEqual(extractCompanyNames('We are Dishoom Limited (referred to as "we")'), ['Dishoom Limited'])
  assert.equal(normCompanyName("RUDY'S PIZZA LIMITED"), normCompanyName("Rudy’s Pizza Ltd."))
})

test('only active companies count', () => {
  assert.equal(isEmailableCompany({ company_status: 'active', type: 'ltd' }), true)
  assert.equal(isEmailableCompany({ company_status: 'dissolved', type: 'ltd' }), false)
  assert.equal(isEmailableCompany({ company_status: 'active', type: 'scottish-partnership' }), false)
})

test('finds contact and privacy links on the same site', () => {
  const html = '<a href="/privacy-policy">P</a><a href="https://other.com/contact">X</a><a href="/contact-us">C</a><a href="/menu">M</a>'
  assert.deepEqual(usefulLinks(html, 'https://www.bar.co.uk/'), ['https://www.bar.co.uk/contact-us', 'https://www.bar.co.uk/privacy-policy'])
  assert.equal(walkLabel(260, 'AO Arena'), '3 min walk from AO Arena')
})

test('never picks another branch\'s inbox', () => {
  assert.equal(pickEmail(['york@rudyspizza.co.uk', 'peterstreet@rudyspizza.co.uk'], 'https://www.rudyspizza.co.uk/', 'Manchester'), 'peterstreet@rudyspizza.co.uk')
  assert.equal(pickEmail(['leeds@bar.co.uk'], 'https://bar.co.uk', 'Manchester'), null)
})

test('legal / data-protection inboxes are never picked (Tim Hortons, Roxy Ball Room, 9 Nov 2026)', () => {
  assert.equal(pickEmail(['thgdpr@timhortons.co.uk'], 'https://www.timhortons.co.uk', 'Birmingham'), null)
  assert.equal(pickEmail(['dataprotection@roxyleisure.co.uk', 'birmingham@roxyleisure.co.uk'], 'https://www.roxyleisure.co.uk', 'Birmingham'), 'birmingham@roxyleisure.co.uk')
})

test('advertising never goes to booking desks, chains or institutions', () => {
  assert.equal(advertEmailProblem('reservations@thebocardo.co.uk'), 'booking inbox')
  assert.equal(advertEmailProblem('bookings@pub.co.uk'), 'booking inbox')
  assert.equal(advertEmailProblem('manchesterbookings@cosyclub.co.uk'), 'booking inbox')
  assert.equal(advertEmailProblem('reception@townhousemanchester.com'), 'booking inbox')
  assert.equal(advertEmailProblem('gfal@leeds.ac.uk'), 'institution')
  assert.equal(advertEmailProblem('cafe@stmaryscathedral.org.uk'), 'institution')
  assert.equal(advertEmailProblem('info.belfastcity@maldronhotels.com'), 'big chain')
  assert.equal(advertEmailProblem('info@thepudding-pantry.co.uk'), null)
  assert.equal(advertEmailProblem('hello@burgerboi.co.uk'), null)
  assert.equal(advertEmailProblem('hello@thehostel.co.uk'), null)
})

test('emails: an encoded space before a mailto address is dropped, not kept as "%20…" (26 Nov 2026)', () => {
  const emails = extractEmails('<a href="mailto:%20admin@squashliverpool.co.uk">%20admin@squashliverpool.co.uk</a>')
  assert.deepEqual(emails, ['admin@squashliverpool.co.uk'])
})

test("emails: an OpenStreetMap address on another business's domain is not used (26 Nov 2026)", () => {
  assert.equal(pickEmail([], 'http://brunelraj.co.uk/', 'Bristol', 'sue@suefosterjewellery.co.uk'), null)
  assert.equal(pickEmail([], 'https://www.spiceroutecardiff.com', 'Cardiff', 'info@spiceroute.com'), null)
  assert.equal(pickEmail([], 'https://www.thegarnet.co.uk/', 'Norwich', 'info@thegarnet.co.uk'), 'info@thegarnet.co.uk')
  assert.equal(pickEmail(['people@cherryreds.com', 'news@cherryreds.com'], 'https://www.cherryreds.com/', 'Birmingham'), null)
})

test('emails: the right team for an advertising email, using the labels on the page (27 Nov 2026)', async () => {
  const { emailContexts } = await import('./outreachFind.ts')
  // 100 Princes Street's contact page: bookings, guest experience, HR, central sales, influencers
  const html = `<p>Telephone: 01312 873 100<br>Email: <a href="mailto:bookps@100princes-street.com">bookps@100princes-street.com</a></p>
    <h3>Group Reservations</h3><p>(For bookings of 5 rooms or more)</p>
    <h3>Guest Experience Team</h3><p>Email: guestexperiences@100princes-street.com</p>
    <h3>People &amp; Culture</h3><p>Email: <a href="mailto:contactpandc@rchmail.com">contactpandc@rchmail.com</a></p>
    <h3>Sales Team</h3><p>Email: <a href="mailto:uksales@rchmail.com">uksales@rchmail.com</a></p>
    <h3>Influencer Enquiries</h3><p>Email: influencers@rchmail.com</p>`
  const found = extractEmails(html)
  assert.equal(pickEmail(found, 'https://www.100princes-street.com/contact', 'Edinburgh', null, emailContexts(html, found)), 'uksales@rchmail.com')
  // marketing@ beats info@, info@ beats a person, bookings never
  assert.equal(pickEmail(['bookings@bar.co.uk', 'jo@bar.co.uk', 'info@bar.co.uk', 'marketing@bar.co.uk'], 'https://bar.co.uk', 'Leeds'), 'marketing@bar.co.uk')
  assert.equal(pickEmail(['bookings@bar.co.uk', 'jo@bar.co.uk', 'info@bar.co.uk'], 'https://bar.co.uk', 'Leeds'), 'info@bar.co.uk')
  assert.equal(pickEmail(['reservations@bar.co.uk', 'reception@bar.co.uk'], 'https://bar.co.uk', 'Leeds'), null)
  // a label wins over the address: "Reservations: jo@" is not used, "Press & partnerships: jo@" is first choice
  const h2 = '<p>Reservations: jo@bar.co.uk</p><p>Press and partnerships: sam@bar.co.uk</p><p>info@bar.co.uk</p>'
  const f2 = extractEmails(h2)
  assert.equal(pickEmail(f2, 'https://bar.co.uk', 'Leeds', null, emailContexts(h2, f2)), 'sam@bar.co.uk')
  // another domain only when the site labels it a marketing/sales team: never a web designer's address
  const h3 = '<p>info@bar.co.uk</p><footer>Website by: hello@pixelagency.com</footer>'
  const f3 = extractEmails(h3)
  assert.equal(pickEmail(f3, 'https://bar.co.uk', 'Leeds', null, emailContexts(h3, f3)), 'info@bar.co.uk')
})
