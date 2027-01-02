# Stage 3B: theatre and council imports fail safely

**Current branch: `data/stage-3-final-review`; newest counts and release order: `stage-3-final-review.md`.** First built on `data/stage-3b-combined`, on top of `data/event-identity-foundation`, together with 3B-2. It replaces `data/theatre-council-failure-safety` and `data/unlisted-status`. No migration has been run, no live data changed, not deployed.

## What changes

| | Before | Now |
|---|---|---|
| Theatre moves a show to a new page | 7 performances cancelled | Same rows, same addresses on our site, new booking link (BL-13) |
| One show's dates cannot be read | Its performances cancelled, job "ok" | Left alone, named in the report, job "partial" (BL-14) |
| Dates come back empty for a running show | Performances cancelled | Treated as a failed read |
| A performance is missing from a full read | Cancelled | Status kept, reported by name |
| A council page is gone | Cancelled | Status kept, counted as gone (BL-04, BL-17) |
| A council event moves out of our area | Cancelled | Left as it is, counted |
| A council page lists a show we hold as cancelled | Back on sale | Stays cancelled, reported (BL-03b) |
| A council page lists a show its seller cancelled | Added as a new page | Not added, counted |
| Another show in the building within ten minutes | This one was left out, whatever its title | Judged by the shared rules: the same show is not repeated, another show is listed, a doubtful one is reported |
| Two council pages with one title and date | The second was dropped, whatever its venue or time | Compared by building and start: matinee, evening and another theatre are each kept |
| A council gives a show a new page | Old row cancelled, a second row added | Same row, new link, once the old page is seen to be gone. If the old row is stored as cancelled, nothing is listed and a person is told (2 January) |
| A page now leads to another page (another date, another show) | The row took that page's date | Left as it is, reported (found in the live test run) |
| A council page gives a day already gone for a show still to come | The show moved to that day and left the site | Not moved, reported |
| The source says "cancelled" | Cancelled | Cancelled, with who said it and when (`details.status_said`) |
| The theatre's own box office later says it is on | Back on sale | Back on sale, only if the theatre was the one that cancelled it |
| A council page later says it is on | Back on sale | Stays off, reported: a listings page may simply be old. The same for a decision made by a seller or by hand |
| Theatre refresh of a sold-out show | Set back to "upcoming" | Stays sold out |
| Council refresh of a start time set by hand or taken from the seller | Overwritten | Kept while the day agrees |
| First performance on a page passes | The next one was written over its row, then listed twice | Each keeps its own row |
| Our own rows cannot be read | Everything looked new | Nothing is written, run "failed" |
| A write fails | Job "ok" | Counted, job "partial" |

A theatre performance is found by the theatre's full id, stored in `details.spektrix` with the client and show id. HOME's older rows are found by the number in their link and then given the full id.

Each theatre is read, compared and reported alone. In the job history a theatre run that is not complete is an error, with the reason. For councils one site being down does not fail the job, but refused writes do.

## Limits, records and report-only runs

- **Cancellations are capped on every path** (council 50 a run, theatres 20). What is over the cap is counted, not done, and makes the run partial.
- **A run is "ok" only when everything was read, written and recorded.** A failed write of the page ledger, an unread robots.txt, a re-check without an answer, a page left over: each is named in `incomplete`, and the run is "partial" or "failed". An event whose write failed is not recorded as read, so the next run tries it again. Pages left for the next turn are normal for the councils and do not make the job an error; a failure does, and it names the sites.
- **Report-only:** `?dry=1` on both jobs, with `key`, `city` and `pages` for one council and `client` for one theatre. No event, venue, hide, ledger, source or job record is written: the database client itself refuses writes. The report lists each intended change, and separately held cancellations, missing data, conflicts with a seller, questions, and permission.

## Permission withdrawn by a theatre

Only an explicit "no" (`attribute_ThirdPartyListings: false`) on a complete read counts, and only for rows whose full performance id is in that show's own list. A missing flag, a failed read or an absent performance is not a "no"; it is reported.

- A page that is only the theatre's: hidden (`listing_hides`, by `theatre-permission`), with the reason. Its id, address and status stay. It is never marked cancelled.
- A page others use (a seller's link, or other listings folded or grouped into it): stays up, and only the theatre's own booking link comes off.
- Permission back: shown again, link back, nothing else changed. A page hidden by a person stays hidden.
- 20 a run at most, so one mistake at the theatre cannot empty its listings. Today it would hide none.

## Effects to expect after release

- **Fewer cancellations, and some stale pages.** A council event whose page has gone now stays listed until its date. 3B-2 gives those an honest "no longer listed".
- **The 120 theatre rows stored as cancelled do not come back by themselves.** See the live test run below.
- On the first night about 500 theatre rows are written once, to store the full performance ids.
- A failed theatre read is tried twice, which can add up to 20 seconds per show that hangs.
- Not covered: the Ticketmaster sweep, the feed import (BL-03a) and the facts check still use their own rules. They follow in 3C and 3D.

## Live test run, report-only, 31 December

The real importers against the real sources, with an in-memory copy of our data (`scripts/stage3/dry-run.ts`). It cannot reach production and stops if anything is written. Nothing was. Each site was read one page at a time, at its own crawl delay, 25 pages at most.

**Theatres**

| | Derby | Nottingham Playhouse | HOME |
|---|---|---|---|
| Result | complete | complete | complete |
| Performances we may list | 140 | 279 | 103 |
| Would store the full ids | 134 | 266 | 100 |
| of those, also a new booking link (Sister Act) | 7 | | |
| Folded into a seller's page: left alone | 6 | 13 | 3 |
| Would add, cancel, hide or put back | 0 | 0 | 0 |
| Failed reads, conflicts, questions | 0 | 0 | 0 |
| Held as cancelled, theatre sells it | **7** | 0 | 0 |
| Held as cancelled, a kind we do not list | 10 | 103 | 0 |

**The 120 cancelled theatre rows, each checked with its theatre.** The theatre has cancelled none of them.

| Rows | What they are | Suggested |
|---|---|---|
| **7** | *Sister Act*, Derby, 11 to 16 May 2027. All seven are on sale | Restore, when repair is approved |
| 10 | Derby schools performances: *Romeo & Juliet* at 10:15 (8), *Horrible Histories* (2) | Leave off: the import leaves these out |
| 103 | Nottingham lounge upgrades, youth classes, business club, choir, "Dedicate a Seat" | Leave off: not shows |

**Councils and tourism sites, all 50 sources.** Counts per source are in `stage-3b-dry-run-counts.csv`, every proposal in `stage-3b-dry-run-proposals.csv`.

| | |
|---|---|
| Result | 18 complete, 24 partial, 8 failed |
| Pages listed by the sites / read in this test | 75,875 / 455 |
| Unchanged | 123 |
| Already on the site from another seller | 25 |
| Would add / update | 92 / 13 |
| Would cancel or put back on sale | 0 |
| Questions, nothing done | 13 |
| **Page gone, event kept** | **37. The live code would cancel 20 of these**; its safety stop covers the other 17 (Liverpool, Southampton) |

- **Partial** is mostly the 25-page limit of this test: 41,752 pages were left for later runs.
- **Failed:** yorkshire.com (6 sources), Glasgow and the British Library did not give their list to this workspace, and nothing was changed for them. Production read yorkshire.com and the British Library this morning. **Glasgow fails in production too**: the site's event list needs a look, separately.
- The sample reads what is due today. It is not a full reading of every site.

**The test found a fault that fixtures had not shown.** When one date's page is retired, some sites send the reader to another page. Our import then moved the row to that page's date. Five rows in the sample: Jack Whitehall (6 to 25 February), Scott Bennett, Mic Drop and a street tour at Visit Leeds, and Taskmaster in Manchester, whose page now leads to a football league. Such a page now changes neither date nor status, and is reported. The live code still does this.

**Seen, not changed here:** 17 of the 92 additions began before today. Most are running exhibitions and pantomimes, but some carry a first date years back (*The Big Market Boogie* 2007, *Serpentine Podcast* 2018). The live import accepts these too.

## Tests

`tests/release/theatre-council-safety.test.ts` (46), `src/lib/statusHold.test.ts` and `src/lib/copyCheck.test.ts`. BL-03b, 04, 13, 14 and 17 are now ordinary tests that block a release. The interrupted-run test cuts the import after each write in turn and checks the next run ends in the same place. The code was also broken on purpose in 18 places, the planner included, to check that the tests notice. Two were missed at first (the limit on hiding, and one id on two rows); both now have a test.
