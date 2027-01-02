# Stage 3D: the merge job, the facts check and the canonical SQL (2 Jan 2027)

Branch `data/stage-3d-merge-canonical`, from approved 3C commit `5d06870`. Not merged, not deployed, migration not run, no live data changed.

## What was destroying listings
1. **The grouping chose closed pages.** `event_canonical_base` could let a merged or hidden page stand for a show. The live page then left every list: 26 shows.
2. **The listings check and the merge undid each other.** At 05:30 the check hid one of two identical listings. At 05:35 the merge joined the other one into the hidden one. 51 coming shows are on no list at all; their pages still open.
3. **The merge had its own title rule.** It dropped everything after ":" or " - ", so "Candlelight: Queen" was "Candlelight: Adele".
4. **The facts check had five more rules** for what one show is, and moved no links in two of them.

## What decides now
`mergePlan.ts` is the only place that joins pages, on the shared rules (`performanceIdentity.ts`, `planDuplicates`). `eventMerge.ts` loads and writes.

| Joined | Only when |
|---|---|
| Same performance | every page of the group is certainly the same performance, with equal titles and the same start, or a stated doors time. Never with no time on one side, never on "about the same time" |
| Extra (hotel bundle, merchandise) | there is one show it can belong to, in that building. It brings no ticket link |
| Cancelled page | its own source, or a better one, lists the performance again. Never into a resale or tourism copy, never over a person's word |

Everything else is a question on Decisions (50 new ones a run). Hidden pages take no part. Pairs a person marked "not the same show" stay apart.

- **Links move with the page:** See Tickets, Gigsberg, Viagogo, StubHub, and now Ticketmaster and Theatre Tickets Direct, each with its price. Two different links of one seller: both stay where they are and a person is asked. A second Ticketmaster listing stays on offer as "Another Ticketmaster listing".
- **`merged_into` is written last.** Cut short, both pages stand and the next run finishes. Each page is read again just before it is joined.
- **Limits:** over 150 joins in a run, none is made. 240 seconds, then it stops and says so. A list that cannot be read whole means nothing is written.

## Removed
`venueFamilyMerge.ts`, most of `venueFamily.ts` (`sameShow`, `isSameShow`, `findDuplicateGroups`, `sameVenueTwin`, ...), `actDuplicates.ts`, `timePairs.ts`, `sellerFirst.ts`, `factsCheck.pickKeeper`, facts check steps 1, 6 (pairs), 7, 9 and the folding in 13, and the automatic hiding in the listings check.

- Step 7 moved pages and links when a seller changed a date. The 3C matchers do that now.
- Step 6 guessed "the earlier time is doors" and rewrote 86 starts every night.
- Step 0 (league fixtures) joins only at one ground, and takes the links along.
- Step 4 (festival days on one page) never uses a hidden page.
- Step 12 (a cancelled show's tourism copy) compares the very performance, needs a stated cancellation, and records who said it.

The database functions `facts_duplicate_groups` and `facts_time_pairs` are no longer called. They are left in place for the rollback.

## Report-only
Nothing is joined unless `EVENT_MERGE` is exactly `live`. The same switch holds the joins in step 0 and the cancellations in step 12. A person's "Keep this one" on Decisions always works. Steps 2 to 5, 6b, 8, 10, 11 and 13 write as before.

## Migration 158 (separate, not run)
`supabase/migration_158_canonical_open_pages.sql`, undo `supabase/rollback/migration_158_rollback.sql`. Two views are replaced, in one transaction. It stops if the live views are not the ones read on 2 Jan (md5 `5eb13849...`, `925e6d00...`), or if any open page would still stand behind a closed one. It changes no row: the next `refresh-listings` or merge run applies it. The rollback puts both views back word for word and refreshes at once.

It does not need this code, and this code does not need it.

## Measured on the live catalogue (read-only, 2 Jan)
| | Before | After |
|---|---|---|
| Grouping query, production, 49,327 rows | 18.0 s | 3.5 s |
| Open shows hidden behind a closed page | 26 | 0 |
| Shows in the lists (snapshot) | 45,580 | 45,613: 33 back, none lost |
| Merge job: rows read before deciding | 64,665 act links, 11,909 acts, every event's details | neither acts nor details; the sellers' 20,710 listings instead |
| Merge job: time | 86 s on average | deciding takes 4 s; the whole run can only be timed once deployed |
| Facts check | 145 s on average | 4 of its 14 steps gone; to be timed |

On the snapshot the merge would join 105 pages: 70 copies, 32 extras, 3 listed again. Of 25 ticket links on those copies, 19 move, 4 stay as a second Ticketmaster option and 2 go to a person. 328 questions. A second run joins nothing; stopped at 10, 50 and 90% and run again, or with the rows in reverse, it ends the same.

## Tests
- `tests/release/event-merge.test.ts`: the real jobs, including runs cut after each write to eight tables, then resumed.
- `tests/release/migration-158.test.ts`: the migration and its rollback on a real Postgres (PGlite), from the live views.
- `src/lib/mergePlan.test.ts`: Queen/Adele, Brooke Combe, two theatres, Twist Museum slots and products.
- BL-06, BL-09 (for the canonical SQL), BL-11, BL-12 and BL-20 are now ordinary tests. BL-18 and BL-19 are 3E.
- Replay: `scripts/stage3/merge-replay.ts` and `scripts/stage3/canonical-replay.ts`, on a saved snapshot.

## Known and left
- 33 shows come back with the migration. The 51 in point 2 need their hide removed: a data repair, listed for approval.
- 24 more live rows were joined earlier into a page that is over or cancelled. Some are truly off. Listed for a person.
- The 13 wrong joins in the repair list (Queen/Adele, Brooke Combe) stay until approved. The new job would not make them again.
- 5 premium-ticket pages are listed on their own, because their show is hidden or could be one of two.
- The repair list is unchanged (2,339 lines).

## Order of release
1. 3C live with `SELLER_IMPORT=live`, because moved dates are now followed only there.
2. This branch, `EVENT_MERGE` unset. Read one night's report.
3. Migration 158. 4. `EVENT_MERGE=live`. 5. The approved repairs.

Until step 4 new copies are not joined; the lists still group those with the same title, venue and time.
