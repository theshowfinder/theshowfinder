import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTicketEmail, ticketOutreachPerDay, type TicketProspect } from './ticketOutreach.ts'

const p: TicketProspect = { id: '1', name: 'Seed Talks', city: 'London', email: 'hello@seedtalks.co.uk', sample_event: 'Seed Talks: Future Cities', sample_venue: 'The Book Club', events_seen: 6, unsubscribe_token: 'tok' }

test('paid tickets live: ticketing-first email', () => {
  const e = buildTicketEmail(p, 'first', true)
  assert.equal(e.subject, 'Selling tickets for Seed Talks: keep 100% of your price')
  assert.match(e.text, /keep 100% of your ticket price/)
  assert.match(e.text, /theshowfinder\.com\/sell\/tok/)
  assert.match(e.text, /unsubscribe\/tok/)
  assert.doesNotMatch(e.text, /eventbrite|skiddle|ticketsource|\d%\s*\+/i)
})

test('paid tickets not live yet: never promises paid sales', () => {
  const e = buildTicketEmail(p, 'first', false)
  assert.equal(e.subject, 'Free listings and free tickets for Seed Talks')
  assert.doesNotMatch(e.text, /keep 100%|paid as you sell|ticketing=paid/)
  assert.match(e.text, /free tickets/)
  assert.equal(buildTicketEmail(p, 'follow_up', false).subject, 'Re: Free listings and free tickets for Seed Talks')
})

test('daily limit setting', () => {
  assert.equal(ticketOutreachPerDay(undefined), 20)
  assert.equal(ticketOutreachPerDay('40'), 40)
  assert.equal(ticketOutreachPerDay('500'), 60)
  assert.equal(ticketOutreachPerDay('2'), 5)
  assert.equal(ticketOutreachPerDay('lots'), 20)
})

test('promoters found on our own listings get their show in the first line', async () => {
  const { buildTicketEmail } = await import('./ticketOutreach.ts')
  const p = { id: '1', name: 'Monday Club Events', city: 'Leeds', email: 'a@b.co', sample_event: 'Liam Ó Maonlaí', sample_venue: 'Brudenell Social Club', events_seen: 3, unsubscribe_token: 'abcdefabcdef1234', source: 'listings', sample_event_url: 'https://www.theshowfinder.com/events/liam-o-maonlai-1' }
  const e = buildTicketEmail(p, 'first', true)
  assert.equal(e.subject, 'Liam Ó Maonlaí is on TheShowFinder')
  assert.match(e.text, /Your show Liam Ó Maonlaí at Brudenell Social Club is already listed with us: https:\/\/www.theshowfinder.com\/events\/liam-o-maonlai-1/)
  assert.equal(buildTicketEmail({ ...p, source: 'eventbrite' }, 'first', true).subject.startsWith('Selling tickets'), true)
})
