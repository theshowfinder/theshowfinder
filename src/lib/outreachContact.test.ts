import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findNamedContact, personalAddress } from './outreachContact.ts'

test('a personal address the site names', () => {
  assert.deepEqual(findNamedContact('Meet the team. Sarah Jones runs the kitchen.', 'sarah.jones@bistro.co.uk')?.name, 'Sarah Jones')
  assert.equal(findNamedContact('Sarah Jones, Owner of the Bistro', 'sarah@bistro.co.uk')?.name, 'Sarah Jones')
  assert.equal(findNamedContact('Sarah Jones, Owner of the Bistro', 'sarah@bistro.co.uk')?.role, 'Owner')
})

test('a name beside a role', () => {
  assert.deepEqual(findNamedContact('About us. Tom Price - General Manager. Book a table', 'info@x.co.uk'), { name: 'Tom Price', role: 'Manager', how: 'the website' })
  assert.equal(findNamedContact('Owner: Priya Shah. Head Chef: Dan Moss', 'hello@x.co.uk')?.name, 'Priya Shah')
  assert.equal(findNamedContact('The pub is owned by Gary Lineker since 2010', 'info@x.co.uk')?.role, 'Owner')
  assert.equal(findNamedContact('Founded by Amy Lee and friends', 'info@x.co.uk')?.name, 'Amy Lee')
  assert.deepEqual(findNamedContact('Friends Matt Lovell and Rob Hampton founded The Oystermen in 2016.', 'reservations@oystermen.co.uk'), { name: 'Matt Lovell', role: 'Founder', how: 'the website' })
  assert.equal(findNamedContact('Live Music runs every Friday', 'info@x.co.uk'), null)
})

test('nothing made up', () => {
  assert.equal(findNamedContact('Dine With Us. Book a Table. Private Dining, Manager on duty', 'dine@x.co.uk'), null)
  assert.equal(findNamedContact('Book Table - Owner approved menus', 'info@x.co.uk'), null)
  assert.equal(findNamedContact('Welcome to the Red Lion. Opening hours Monday to Sunday.', 'info@redlion.pub'), null)
  assert.equal(findNamedContact('call our general manager for events', 'info@x.co.uk'), null)
})

test('personal address on their own domain', () => {
  assert.equal(personalAddress(['info@bistro.co.uk', 'sarah@bistro.co.uk'], 'Sarah Jones', 'bistro.co.uk'), 'sarah@bistro.co.uk')
  assert.equal(personalAddress(['sjones@bistro.co.uk'], 'Sarah Jones', 'bistro.co.uk'), 'sjones@bistro.co.uk')
  assert.equal(personalAddress(['sarah@gmail.com'], 'Sarah Jones', 'bistro.co.uk'), null)
})
