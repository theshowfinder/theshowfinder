import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseEventPage, ukDateTime, importableUrl, isPrivateAddress, importedCount } from './eventImport.ts'

const page = `<html><head><title>Ignore me</title>
<meta property="og:image" content="https://img.example.com/og.jpg">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"X"},
{"@type":"MusicEvent","name":"Disco Inferno &amp; Friends","startDate":"2027-07-03T19:30:00Z",
"location":{"@type":"Place","name":"The Hope &amp; Ruin","address":{"@type":"PostalAddress","addressLocality":"Brighton","postalCode":"bn1 4ja"}},
"description":"<p>Best night   in town</p>","image":["/poster.png"],
"offers":[{"@type":"Offer","price":"12.50"},{"@type":"Offer","price":"8"}]}]}</script></head></html>`

test('reads schema.org event data, in UK time', () => {
  const e = parseEventPage(page, 'https://tickets.example.com/e/123')
  assert.equal(e.title, 'Disco Inferno & Friends')
  assert.equal(e.date, '2027-07-03')
  assert.equal(e.time, '20:30') // BST
  assert.equal(e.venueName, 'The Hope & Ruin')
  assert.equal(e.city, 'Brighton')
  assert.equal(e.postcode, 'BN1 4JA')
  assert.equal(e.description, 'Best night in town')
  assert.equal(e.imageUrl, 'https://tickets.example.com/poster.png')
  assert.equal(e.priceFrom, '8')
  assert.equal(e.ticketUrl, 'https://tickets.example.com/e/123')
  assert.equal(importedCount(e), 9)
})

test('falls back to Open Graph when there is no event data', () => {
  const e = parseEventPage('<meta property="og:title" content="Quiz Night"><meta name="description" content="Every Tuesday">', 'https://pub.example.co.uk/quiz')
  assert.deepEqual(e, { title: 'Quiz Night', description: 'Every Tuesday', ticketUrl: 'https://pub.example.co.uk/quiz' })
})

test('broken JSON-LD is ignored', () => {
  const e = parseEventPage('<script type="application/ld+json">{oops</script><title>Gig</title>', 'https://x.example.com')
  assert.equal(e.title, 'Gig')
})

test('date without a zone is taken as local', () => {
  assert.deepEqual(ukDateTime('2027-01-10T19:00:00'), { date: '2027-01-10', time: '19:00' })
  assert.deepEqual(ukDateTime('2027-01-10'), { date: '2027-01-10', time: undefined })
  assert.deepEqual(ukDateTime('2027-01-10T19:00:00+00:00'), { date: '2027-01-10', time: '19:00' })
})

test('only public web links are fetched', () => {
  assert.equal(importableUrl('skiddle.com/e/123')?.hostname, 'skiddle.com')
  assert.equal(importableUrl('http://localhost:3000/x'), null)
  assert.equal(importableUrl('https://10.0.0.1/x'), null)
  assert.equal(importableUrl('https://user:pw@example.com'), null)
  assert.equal(importableUrl('ftp://example.com'), null)
  assert.equal(importableUrl('https://example.com:8080/'), null)
  assert.ok(isPrivateAddress('192.168.1.4') && isPrivateAddress('127.0.0.1') && isPrivateAddress('::1') && isPrivateAddress('169.254.169.254'))
  assert.ok(!isPrivateAddress('104.16.1.1'))
})
