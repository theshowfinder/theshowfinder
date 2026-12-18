import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickActPhoto, seeTicketsFeedImage } from './eventImages.ts'

const stock = 'https://s1.ticketm.net/dam/c/fbc/b293c0ad-c904-4215-bc59-8d7f2414dfbc_106141_TABLET_LANDSCAPE_16_9.jpg'
const act = 'https://s1.ticketm.net/dam/a/1d2/abc_TABLET_LANDSCAPE_16_9.jpg'
const show = 'https://s1.ticketm.net/dam/e/9aa/def_TABLET_LANDSCAPE_16_9.jpg'

test('the act photo first, then the act photo from another show, then another show picture; never the stock one', () => {
  assert.deepEqual(pickActPhoto('https://img.example/x.jpg', [act]), { url: 'https://img.example/x.jpg', source: 'artist' })
  assert.deepEqual(pickActPhoto(stock, [show, act]), { url: act, source: 'act' })
  assert.deepEqual(pickActPhoto(null, [show]), { url: show, source: 'show' })
  assert.equal(pickActPhoto(stock, [stock]), null)
})

test("See Tickets feed thumbnail -> the image on See Tickets' own server", () => {
  assert.equal(seeTicketsFeedImage('https://images2.productserve.com/?w=200&h=200&bg=white&trim=5&t=letterbox&url=ssl%3Ac.ststat.net%2Fcontent%2F%2FEntImg%2F%2F--322725055-70x70.jpg&feedId=35853&k=cc'), 'https://c.ststat.net/content//EntImg//--322725055-70x70.jpg')
  assert.equal(seeTicketsFeedImage('https://example.com/x.jpg'), null)
  assert.equal(seeTicketsFeedImage(null), null)
})
