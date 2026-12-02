import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTodo, buildTodoEmail, explainHold, type TodoCounts } from './adminTodoItems.ts'

const zero: TodoCounts = { listingsWaiting: 0, listingsSoon: [], advertiserApplications: 0, businessesClickedNoSignup: 0, outreachReplies: 0, organiserReplies: 0, promotersOpenedLink: 0, newsToReview: 0, socialReady: 0, decisions: 0, listingChecks: 0, failedJobs: [], businessesToReview: 0 }

test('nothing to do: empty list, no email', () => {
  assert.deepEqual(buildTodo(zero), [])
  assert.equal(buildTodoEmail(buildTodo(zero)), null)
})

test('a listing within a week is urgent and comes first', () => {
  const items = buildTodo({ ...zero, newsToReview: 3, listingsWaiting: 1, listingsSoon: [{ title: 'Comedy Night', date: 'Thu 26 Nov' }] }, 'https://x')
  assert.equal(items[0].key, 'listings')
  assert.equal(items[0].urgency, 'urgent')
  assert.equal(items[0].href, 'https://x/admin/event-submissions')
  const mail = buildTodoEmail(items)!
  assert.equal(mail.subject, 'Urgent: 1 thing needs you today')
  assert.ok(mail.lines.includes('- Comedy Night (Thu 26 Nov)'))
  assert.ok(mail.lines.some(l => l.startsWith('When you have time: 3 news stories to review')))
})

test('only low-priority items: no email', () => {
  assert.equal(buildTodoEmail(buildTodo({ ...zero, socialReady: 2, decisions: 4 })), null)
})

test('held listings are explained in plain words', () => {
  assert.match(explainHold('Ticket link goes to abcomedy.co.uk, not a ticket site we know'), /Usually fine/)
  assert.match(explainHold(null), /quick look/)
})
