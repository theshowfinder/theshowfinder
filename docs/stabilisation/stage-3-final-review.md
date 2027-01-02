# Stage 3A and 3B: final review copy

Branch `data/stage-3-final-review`, 2 January 2027. From the live release `335a6a6`, with `90ca79c` merged in. Nothing is merged to `main`, deployed, migrated or changed in the live data. The details are in the three Stage 3 documents beside this one; this one says what is new and what to check.

## What is in it

- The merge had no conflicts. Both sides had changed one file, `tests/release/smoke.mjs`, in different places. The sitemap release is in it byte for byte, and its checks run with the Stage 3 ones.
- Corrections on top of `90ca79c`, the first two found by running the imports again, then tightened after the review of `af13cdf`:

**1. A council that moves a show to a new page.** Exeter, Brighton and Aberdeen do this every week. Before, the row kept a dead link.
  - A show that is **on** here keeps its row and address and takes the new page's link, only if the old page is gone, or leads to the new one, **when asked in that run**. An old note in the page record that it was gone counts for nothing. A page that is back in the site's list, or answers, keeps its row. A page that does not answer decides nothing, and the new page is not recorded as read, so both are looked at again.
  - The look keeps to robots.txt, the crawl delay, the run's time, and 20 pages a run. What is over the limit makes the run partial and comes first next time.
  - A row stored as cancelled is **never** brought back or listed again by this. The stored data cannot say why it was cancelled: for both Exeter shows (Melanie Baker, Allie Bailey) the page record said "event", not "gone", when the live import cancelled them. They are reported for a person, by name, with both addresses.

**2. Who cancelled it.** A source that says "cancelled" about a row already stored as cancelled with no reason is now put on record, marked as confirming it. It counts as no new cancellation and uses none of the limit. Who decided it first stays unknown, so that source cannot undo it alone. A higher source that confirms a lower one's cancellation takes over the record; a lower source never touches a higher one's.

**3. What counts as a match.** "A v B" alone no longer does. It needs the sport or competition named, a team on both sides, or a source that files it under sport. On the 2,247 real listings with a "v" that the old rule took for matches, it keeps 2,174; the rest are plays, club nights, tribute acts and a few StubHub boxing nights not filed under sport, which follow the ordinary rules. *Derek V Derek* keeps both its performances.

## Checked again

| Point | Result |
|---|---|
| Shared matching rules | Unit tests and the real importers. No performance id is shared by two events, except four StubHub matches listed under their old and new dates (known) |
| Failed reads | Theatres and councils: a failed, empty or partial read cancels nothing, and the run says so |
| Cancellations hold | No theatre or council import, second run or half feed lists a cancelled show again. The Hear'Say & Liberty X tests pass for the planner; the live feed import still fails them (BL-03a, BL-21), which is Stage 3C |
| Performance times | Matinee and evening, two theatres, doors and start, no time given, late starts |
| Migration 157 | 8 tests on a real Postgres. The file is now one transaction that first compares the live definitions of six functions and the view with the tested ones, and undoes everything if one differs or the result is wrong. Read again on 2 January, 11:46 UTC: all seven match. The value is not there yet |

## Imports, report-only, 2 January

The real importers on the real sources, with a copy of today's data in memory. Nothing was written.

| | Derby | Nottingham Playhouse | HOME |
|---|---|---|---|
| Result | complete | complete | complete |
| Performances we may list | 137 | 276 | 102 |
| Would store the full ids | 131 | 263 | 99 |
| Would add, cancel or hide | 0 | 0 | 0 |
| Held as cancelled, theatre sells it (*Sister Act*) | 7 | 0 | 0 |

| Councils, all 50 sources | |
|---|---|
| Result | 19 complete, 23 partial, 8 failed |
| Pages read | 500 (25 a site at most) |
| Would add / update | 75 / 10 |
| Would cancel or put back on sale | 0 |
| Listed events whose page is gone: kept | 39. The live code would cancel 22 of them; its safety stop covers 17 |
| Questions, nothing done | 43, of them 15 Swansea shows with a Welsh and an English page |

The 8 that failed are yorkshire.com (6), Glasgow and the British Library: they do not give their list to this workspace. Glasgow fails in production too.

All 50 sources and the three theatres were run again with the corrected code: the same proposals, line for line, and nothing written. Two rows had moved pages (Liverpool) and were followed. With the data of 31 December, Exeter's two shows are reported for a person, not listed.

## Repair plan, 2 January

2,339 lines, all "not approved". 49,705 future events and 20,710 seller listings.

| Repair | 31 Dec | 2 Jan |
|---|---|---|
| Take off a resale copy of a cancelled show (the four Hear'Say dates) | 4 | 4 |
| Show again | 22 | 22 |
| Separate two performances wrongly joined | 12 | 13 |
| Check a cancellation with its source | 417 | 398 |
| Move a link | 7 | 7 |
| Attach a link | 92 | 89 |
| Join copies | 94 | 91 |
| Add a missing session | 524 | 498 |
| Second offer | 17 | 15 |
| A person decides | 1,224 | 1,202 |

The corrections after the review changed none of these lines.

Of the 19 cancellations no longer on the list, 17 have passed and 2 were listed again by the live import on 1 January (Exeter, above). The new separation is Brooke Combe's matinee, joined to her evening show by the live merge job since 31 December.

## Release order

1. Independent review and GitHub check of this branch.
2. Fast-forward `main` to it. No data changes; the imports begin to follow the new rules on their next run.
3. Check live: the sitemap, a cancelled, a postponed and a sold-out show, and the first theatre and council runs.
4. Only then migration 157, by hand, after approval, the whole file at once. It checks the fingerprints itself as its first step. Its last line must read `value_added 1`, `true`, `true`, `true`, `0`. Merging cannot apply it: nothing in the release runs it.
5. Check that free and paid booking still work.
6. Stage 3C. Nothing writes "unlisted" until steps 4 and 5 are done.

Undo for step 2: Instant Rollback in Vercel to `335a6a6`, before step 4. After step 4 it is still safe while no row is "unlisted".

## Remaining risks

- **Fewer cancellations, more stale pages.** A council event whose page is gone stays listed until its date, unless the council gives it a new page. "Unlisted" solves that, in a later branch.
- **Shows wrongly cancelled before this release stay off until a person looks.** The live import brings some back by accident when the council gives them a new page (68 since 29 November). After release those are reported instead. 191 council rows are in this group, all in the plan under "check a cancellation". New ones no longer arise, because a vanished page no longer cancels.
- **A new page with a changed title, venue or time** is a question, not a move.
- **The live merge job, feed import, matchers and facts check still use their own rules** (BL-03a, 05, 06, 12, 15, 16, 18, 19, 21). Until 3C and 3D they can join or relist shows wrongly, as now.
- **The repair plan ages.** It must be made again just before any repair is approved.
- The council tests read at most 25 pages a site; the larger sites have thousands due.
- The first night writes about 490 theatre rows once, to store their full ids.
