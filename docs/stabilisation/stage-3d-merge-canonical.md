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
| Extra (hotel bundle, merchandise) | there is one show it can belong to, in that building. The show's page offers it under its own name |
| Cancelled page | there is proof that it is on again: a recorded cancellation and, after it, the box office's own system listing the performance (`decideStatus`). Equal rank is no proof; that is a question. Never over a person's word |

Everything else is a question on Decisions (50 new ones a run). Hidden pages take no part. Pairs a person marked "not the same show" stay apart.

- **Two real ticket options are never reduced to one.** Different links of one seller, Ticketmaster included, or two different booking pages: both pages stay and a person is asked. Otherwise every link moves, with its price.
- **Direct ticketing is left out.** An organiser's page, or one with our ticket types, orders, tickets or discount codes, takes no part in any automatic join, on either side. Nobody, not even on Decisions, can make such a page lead elsewhere: nothing here moves a checkout or a booking.
- **Checked again right before each join:** pages unchanged, not hidden, not ruled out by a person, no checkout, no new link clash. This covers the nightly merge, the league's fixtures and the festival days.
- **`merged_into` is written last.** Cut short, both pages stand and the next run finishes.
- **Limits:** over 150 joins in a run, none is made. 240 seconds, then it stops and says so. A list that cannot be read whole means nothing is written.

## Removed
`venueFamilyMerge.ts`, most of `venueFamily.ts` (`sameShow`, `isSameShow`, `findDuplicateGroups`, `sameVenueTwin`, ...), `actDuplicates.ts`, `timePairs.ts`, `sellerFirst.ts`, `factsCheck.pickKeeper`, facts check steps 1, 6 (pairs), 7, 9 and the folding in 13, and the automatic hiding in the listings check.

- Step 7 moved pages and links when a seller changed a date. The 3C matchers do that now.
- Step 6 guessed "the earlier time is doors" and rewrote 86 starts every night.
- Step 0 (league fixtures) joins only at one ground, and takes the links along.
- Step 4 (festival days on one page) is an explicit rule of its own (`planFestivals`, `foldFestival`). It also never let the next day take over when the first was over: the days stayed behind a past page. Fixed.
- Step 12 (a cancelled show's tourism copy) compares the very performance, needs a stated cancellation, and records who said it.

The database functions `facts_duplicate_groups` and `facts_time_pairs` are no longer called. They are left in place for the rollback.

## Report-only
Nothing is joined unless `EVENT_MERGE` is exactly `live`. The same switch holds the joins in step 0, the joining and reopening of festival days in step 4, and the cancellations in step 12. Until then they are reported. A person's "Keep this one" on Decisions works. Steps 2, 3, 5, 6b, 8, 10, 11 and 13 write as before.

## Migration 158 (separate, not run)
One entry in the lists now means: same title, building, day and **exact start**, or one of two sellers states the other's start as its doors time. Closeness in time is no reason and nothing is chained. The doors rule does not hold when one seller sells both, when the earlier page has doors of its own, or when more than one pair of times fits.
- **Attractions** have their own rule: a family listing whose title ends in a kind of entry. Slots of one product less than 90 minutes after each other share an entry, as before, and that entry's page offers every slot.
- **Packages** go with a performance only by its exact start, or when it is the only one that day. A cancelled session counts as one the package may belong to.
- **Pages that sell tickets themselves** are always their own entry.

`supabase/migration_158_canonical_open_pages.sql`, undo `supabase/rollback/migration_158_rollback.sql`. Two views are replaced, in one transaction. It stops if the live views are not the ones read on 2 Jan (md5 `5eb13849...`, `925e6d00...`), or if any open page would still stand behind a closed one. It changes no row: the next `refresh-listings` or merge run applies it. The rollback puts both views back word for word and refreshes at once.

Release the code first: it is what offers every slot and the StubHub and Theatre Tickets Direct links on a shared page.

## Measured on the live catalogue (read-only, 2 Jan)
| | Before | After |
|---|---|---|
| Grouping query, production, 49,316 rows | 18.0 s | 3.7 s |
| Open shows hidden behind a closed page | 26 | 0 |
| Entries in the lists (snapshot) | 45,580 | 45,718: 138 more, none lost |
| Entries in the lists (production, read-only) | 46,109 | 46,240, none lost |
| Ticket links on open pages behind another, offered on the page that stands for them | 973 of 1,000 | 899 of 899 |
| Our own checkout behind another page | 1 | 0 |
| Merge job: rows read before deciding | 64,665 act links, 11,909 acts, every event's details | neither acts nor details; the sellers' 20,710 listings instead |
| Merge job: time | 86 s on average | deciding takes 4 s; the whole run can only be timed once deployed |
| Facts check | 145 s on average | 4 of its 14 steps gone; to be timed |

The 138: 26 were behind a closed page; 92 start at another time and nothing says it is the same performance; 19 are packages that fit no one session; 1 is an organiser's page. Only two ordinary groups with two different times are left, and both state the doors time.

On the snapshot the merge would join 74 pages: 42 copies and 32 extras. All 17 ticket links on the copies move, and all 32 extras stay on offer. 72 pages sell tickets themselves; none is touched. 359 questions. A second run joins nothing; stopped at 10, 50 and 90% and run again, or with the rows in reverse, it ends the same.

## Tests
- `tests/release/event-merge.test.ts`: the real jobs, including runs cut after each write to eight tables, then resumed.
- `tests/release/migration-158.test.ts`: the migration and its rollback on a real Postgres (PGlite), from the live views.
- `src/lib/mergePlan.test.ts`: Queen/Adele, Brooke Combe, two theatres, Twist Museum slots and products.
- BL-06, BL-09 (for the canonical SQL), BL-11, BL-12 and BL-20 are now ordinary tests. BL-18 and BL-19 are 3E.
- Replay: `scripts/stage3/merge-replay.ts` and `scripts/stage3/canonical-replay.ts`, on a saved snapshot.

## Known and left
- Many of the 92 are one show listed by two sites an hour apart, doors on one and start on the other, without saying so. They will show twice until a person settles the question or a source states the doors. That is the price of not guessing.
- While `EVENT_MERGE` is off, no festival day takes over from a past one, and new festivals show one entry a day.
- 26 shows come back with the migration. The 51 in point 2 need their hide removed: a data repair, listed for approval.
- 24 more live rows were joined earlier into a page that is over or cancelled. Some are truly off. Listed for a person.
- The 13 wrong joins in the repair list (Queen/Adele, Brooke Combe) stay until approved. The new job would not make them again.
- One organiser's page (Britallica, Leeds) was joined into a Ticketmaster page before this. Listed with the 24.
- The repair list is unchanged (2,339 lines).

## Order of release
1. 3C live with `SELLER_IMPORT=live`, because moved dates are now followed only there.
2. This branch, `EVENT_MERGE` unset. Read one night's report.
3. Migration 158. 4. `EVENT_MERGE=live`. 5. The approved repairs.

Until step 4 new copies are not joined; the lists still group those with the same title, venue and start.
