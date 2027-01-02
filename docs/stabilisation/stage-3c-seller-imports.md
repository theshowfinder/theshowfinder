# Stage 3C: seller imports and matchers on the shared rules (2 Jan 2027)

Branch `data/stage-3c-seller-imports`, from live `cc2a63f`. No migration, no live data changed, nothing writes `unlisted`.

## What changed
- **One place decides.** `feedReconcile.ts` says which page a See Tickets, Gigsberg or StubHub listing belongs to. `sellerPages.ts` turns our pages and a seller's list into its input, `sellerLinks.ts` turns its answer into row and button changes, `sellerJobs.ts` reads and writes. `feedEventImport.ts` only builds pages.
- **Removed:** the three matchers (`seeTicketsMatching`, `gigsbergMatching`, the matcher in `stubhubCatalogue`), See Tickets' scoring rules, the import's own duplicate and "venue busy" rules, the StubHub move rules, the second Gigsberg matcher in `gigsberg.ts` and three old scripts.
- **Rules added to the shared engine:** another day of an event that has one page is a question; so is something else on in the very same building at about the same time (90 min for resale sites, 45 for See Tickets); a listing found through a folded copy must fit the page's own building, day and session.
- **Sellers and status:** a resale copy follows a cancellation by a higher source and records who said it. A seller never puts a show back on sale.

## Report-only
Nothing is written unless `SELLER_IMPORT` is exactly `live` in the environment. It is not set, so the first run after release reports. The database client used then refuses writes. `feed_import_state` still applies on top, and `?dry=1` forces a report.
While it only reports, new seller listings get no button, StubHub "from" prices do not move and no page is made from a seller, so keep it short. The jobs answer with every decision (`lines`); `job_runs` keeps the counts. `sync-gigsberg` still takes off links that no longer sell.

## Limits
| What | Limit | Beyond it |
|---|---|---|
| New pages in a run, all sellers together | 100 (the setting can lower it) | counted, made on later nights |
| Existing links undone: catalogue links, or events whose real button would go or change | 100 per seller, each counted before the first write | nothing at all is written for that seller, and the run is marked as failed |
| Copies of cancelled shows taken off sale | 20 | the rest next time, listed |
| Gigsberg ticket checks | 300 | later runs |
| Listing not seen in its feed for 60 hours | no new page | |
| A list with under 70% of our own pages' listings, or of the listings our buttons point to | nothing in it is used: no match, button or price | the run is marked as failed |
| A read that returns fewer rows than the table says it has | nothing is written | the run fails |

## Left alone on purpose
- A listing already on a page it does not fit is counted (`linkedButWrong`) and left for the repair list.
- Links set by a person, even when the listing leaves the feed.
- Every ticket address, to the letter: one typed by hand, and the same listing under another form of its address (25 Gigsberg buttons).
- Links to a page that is cancelled or hidden.
- A listing missing from the feed is only counted. No page comes down for it.

## Order and deadline
Everything is worked out first. Then, in small batches, each checked against the deadline: cancelled copies off sale, moved pages, listings, buttons. A button is only written when the listing and page behind it were. What is left is counted by kind (`notWritten`) and done by the next run.

## Jobs say when they fail
A job answers `success: true` only when all of it was done. Otherwise it gives the reason, with `partial: true` when some of it was. This covers the matchers, the import, `sync-see-tickets`, `sync-stubhub`, `sync-gigsberg`, `sync-gigsberg-sweep` (any place not fully read) and `check-gigsberg-inventory` (any check without an answer). `job_runs` only knows ok and error, so a partial run is stored as error with "Partly done: " in front. The admin health page shows REPORT ONLY and PARTLY DONE as states of their own.

## Newcastle premium tickets (Hear'Say & Liberty X, 4 May 2027)
Ticketmaster still lists them on sale; it cancelled the show, and both acts called off the whole tour (`officialCancellations.ts` has the source). The repair plan now names this page as `cancel-package`. It is still only a proposal: a person approves it and Ticketmaster has to say "cancelled" about the show again that day. Every other package for a cancelled show stays a question.
Ticketmaster's refresh replaces status and details, so it would have put the page back on sale. It now leaves a cancellation recorded by a person (`details.status_said.by` = `person/<name>`) alone. No row has such a record yet.

## Tests
`tests/release/gigsberg-sync.test.ts` covers the account sync. `tests/release/seller-imports.test.ts` runs the real jobs: report-only, sessions, venues, moved dates, Newcastle premium tickets, extras, tracking, limits, and runs cut after 0 to 3 writes to each table. BL-03a, 05, 15, 16 and 21 are now ordinary tests. Left for 3D and 3E: BL-06, 09, 11, 12, 18, 19, 20.
