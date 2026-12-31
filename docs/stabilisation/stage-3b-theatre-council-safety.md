# Stage 3B: theatre and council imports fail safely

Branch `data/theatre-council-failure-safety`, on top of `data/event-identity-foundation`. No migration, no live data changed, not deployed. Nothing was run against the live theatre systems or council sites: all results are from fixtures through the real import code.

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
| The source says "cancelled" | Cancelled | Cancelled, with who said it and when (`details.status_said`) |
| The same source later says it is on | Back on sale | Back on sale, only if it was the one that cancelled it |
| Theatre refresh of a sold-out show | Set back to "upcoming" | Stays sold out |
| Council refresh of a start time set by hand or taken from the seller | Overwritten | Kept while the day agrees |
| First performance on a page passes | The next one was written over its row, then listed twice | Each keeps its own row |
| Our own rows cannot be read | Everything looked new | Nothing is written, run "failed" |
| A write fails | Job "ok" | Counted, job "partial" |

A theatre performance is found by the theatre's full id, stored in `details.spektrix` with the client and show id. HOME's older rows are found by the number in their link and then given the full id.

Each theatre is read, compared and reported alone. In the job history a theatre run that is not complete is an error, with the reason. For councils one site being down does not fail the job, but refused writes do.

## Effects to expect after release

- **Fewer cancellations, and some stale pages.** A council event whose page has gone now stays listed until its date. 3B-2 gives those an honest "no longer listed".
- **The 120 theatre rows stored as cancelled do not come back by themselves.** Each night the job names those the theatre still lists. That list is the evidence the repair needs.
- A theatre show that loses its third-party permission used to be cancelled. It is now only reported. **Decision needed:** hide these automatically?
- A failed theatre read is tried twice, which can add up to 20 seconds per show that hangs.
- Not covered: the Ticketmaster sweep, the feed import (BL-03a) and the facts check still use their own rules. They follow in 3C and 3D.

## Tests

`tests/release/theatre-council-safety.test.ts` (19) and `src/lib/statusHold.test.ts` (5). BL-03b, 04, 13, 14 and 17 are now ordinary tests that block a release. The interrupted-run test cuts the import after each write in turn and checks the next run ends in the same place. The code was also broken on purpose in five places to check that the tests notice; one did not at first, and was corrected.
