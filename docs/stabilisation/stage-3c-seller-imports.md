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
| Existing links taken off or moved | 100 per seller | none is, and the run is marked as failed |
| Copies of cancelled shows taken off sale | 20 | the rest next time, listed |
| Gigsberg ticket checks | 300 | later runs |
| Listing not seen in its feed for 60 hours | no new page | |
| A list under 70% of what we hold | nothing in it is used | the run is marked as failed |

## Left alone on purpose
- A listing already on a page it does not fit is counted (`linkedButWrong`) and left for the repair list.
- Links set by a person, and every ticket address as the seller gave it.
- A listing missing from the feed is only counted. No page comes down for it.

## Jobs say when they fail
The matchers, the import, `sync-see-tickets`, `sync-stubhub`, `sync-gigsberg`, `sync-gigsberg-sweep` and `check-gigsberg-inventory` answer `success: false` with the reason when a read or write fails, a list was cut short or time ran out. Before, all of them could fail in part and answer `success: true`.

## Tests
`tests/release/gigsberg-sync.test.ts` covers the account sync. `tests/release/seller-imports.test.ts` runs the real jobs: report-only, sessions, venues, moved dates, Newcastle premium tickets, extras, tracking, limits, and runs cut after 0 to 3 writes to each table. BL-03a, 05, 15, 16 and 21 are now ordinary tests. Left for 3D and 3E: BL-06, 09, 11, 12, 18, 19, 20.
