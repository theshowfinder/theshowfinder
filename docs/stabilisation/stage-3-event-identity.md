# Stage 3: event identity, imports and reconciliation

Branch `data/event-identity-foundation`, from the live Stage 2B release `566cd0e`. Measured on 31 December 2026, read-only.

**This branch changes nothing on the site.** It adds shared rules, a planner that only reports, tests and this document. No importer, job or page uses the new rules yet. No migration is included and no live row was changed.

## 1. What was wrong

Nine places each decide for themselves whether two listings are the same, and the last job to run decides whether a show is on. The live faults all come from that.

| Example | Cause |
|---|---|
| Sister Act, Derby: 7 performances cancelled on 27 Dec | The theatre moved the show to a new page. The page address is part of our key, so all 7 looked new, could not be saved (address taken), and the stored 7 were cancelled as "gone" |
| Trainspotting: 71 Ticketmaster rows cancelled, council copies on sale again | Any council refresh writes `upcoming` over a cancellation |
| YONEX badminton, Night Sky | A council page that vanished is stored as "cancelled" |
| Queen joined to Adele | The nightly merge drops everything after the first ":" or " - ", so both are "candlelight" |
| Hidden live shows (24 by the new count, plus 2 for a person to check) | `refresh_event_canonical` can choose a merged or hidden row as the main one |
| Twist Museum | Same merge fault (peak = standard); start stored as 23:00 the evening before |
| Wales v England Women, listed at 14:45 and 16:45 | Two sources, and no rule for which is believed |
| See Tickets matinees; Cinderella, London Palladium | A gap of hours costs only 0.1 of the match score, so evenings are linked to matinee pages and never get their own. The same title in another theatre that day also counts as a duplicate |

New faults found during the audit:
- **One failed read of one theatre show cancels it.** The Spektrix import treats a failed request as "no performances" and still reports success (BL-14).
- **The merge fault is general.** Any two "Brand: X" / "Brand: Y" listings at one venue within 15 minutes are joined. Nottingham's 9pm comedy shows are inside the 7pm pages.

## 2. Map of jobs

| Job | Writes | How it recognises a listing | When a listing disappears |
|---|---|---|---|
| Ticketmaster sync and sweep | events, artists, venues | Ticketmaster id | Asks Ticketmaster again; confirmed gone = `cancelled` unless another seller has it. Has a control check, cap and 60% stop |
| Council sites | events | page address | 404 = `cancelled`; the safety stop starts at the 10th page |
| Spektrix theatres | events | page address + performance id | `cancelled`, up to 20 a run |
| Feed import (See Tickets, StubHub, Gigsberg) | events | title + town + day, live shows only | - |
| See Tickets, StubHub, Gigsberg catalogues | their own tables | seller id | `gone_at`; See Tickets has a 70% guard |
| See Tickets and StubHub matcher (`decide`) | link on the event | score | link cleared |
| Gigsberg matcher (`decideMatch`) | link on the event | a second, different score | link cleared |
| Organiser and admin | events | by hand | by hand |
| Nightly merge (`venueFamilyMerge`) | `merged_into` | act name, 45 / 30 / 15 minute limits | - |
| Facts check (8 of its steps) | `merged_into`, status | rules of its own, partly SQL | can cancel when a seller says so |
| `refresh_event_canonical` (SQL) | which copy is shown | venue + time + title | - |
| Theatre Tickets Direct (SQL) | link on the event | show name, not the performance | - |

Overlap: matching, importing, merging and showing each compare titles, times and venues with their own code and their own limits, so one job can undo another.

## 3. The shared rules (this branch)

| File | Decides |
|---|---|
| `src/lib/performanceIdentity.ts` | Same, different or **uncertain**. Offer, performance, show and venue are kept apart |
| `src/lib/sourceAuthority.ts` | Which source is believed about status and start |
| `src/lib/feedReconcile.ts` | Turns one feed read into a list of changes. Writes nothing |
| `src/lib/repairPlan.ts`, `scripts/stage3/` | Read-only repair plan and replay, from saved files |

Identity:
1. The same seller id is the same offer, whatever happened to its title, date or address.
2. Another day, building, entry kind, or a title that names something else is a different performance. A title alone never joins anything.
3. Over 90 minutes apart is another performance when any one source lists two that day. If nobody does, it is a question.
4. Up to 45 minutes apart is doors and start. 46 to 90 minutes is a question.
5. A listing with no time joins only when that day has a single performance.
6. A match is played once a day, so two times or two days close together are a question, not two matches.
7. Uncertain is never acted on.

Precedence, highest first: set by hand, organiser, league fixture list, theatre box office (Spektrix), Ticketmaster, See Tickets, Gigsberg and StubHub, council sites.
- **Only a source that says "cancelled" cancels.** A missing page, a missing row or a failed read never does. With no source left the show is "unlisted", which any source can undo.
- A cancellation is undone only by a source at least as high, speaking later. The seller dropping the show from its feed does not undo it.
- **Start:** the highest source that gives a time. A lower source's different day is reported, not followed.
- **Booking link:** each seller keeps its own link on the performance it sells. Council pages inform; they are not sellers.
- A read that did not finish, or that has under 70% of what we hold, says nothing about missing rows.

URLs: the rules keep the stored row, so its address stays. New addresses appear only for sessions that have no page.

## 4. Before and after

**Before: events held, future dates.**

| Source | Events | Live | Merged | Cancelled |
|---|---|---|---|---|
| Ticketmaster | 28,875 | 27,834 | 602 | 438 |
| See Tickets | 7,090 | 6,792 | 269 | 29 |
| Gigsberg (own pages) | 669 | 607 | | |
| StubHub (own pages) | 356 | 313 | | |
| Theatres (Spektrix): Nottingham / Derby / HOME | 372 / 146 / 100 | | | 103 / 17 / 0 |
| Councils, largest: Brighton / Birmingham / Exeter / Leicester / Aberdeen | 1,363 / 800 / 742 / 696 / 550 | | | 66 / 13 / 48 / 38 / 29 |

**After, simulated: the three saved seller catalogues put through the new planner.** Left out: days of festivals and test matches (94 rows; they share one page on purpose), packages, and Gigsberg rows with no tickets.

| | See Tickets | Gigsberg | StubHub |
|---|---|---|---|
| Rows read | 12,363 | 3,725 | 3,444 |
| Before: link on another performance or day | 205 | 38 | 58 |
| Before: link on a cancelled page | 15 | 11 | 5 |
| Links kept as they are | 11,362 | 3,513 | 3,164 |
| Attached to a page we have | 35 | 26 | 67 |
| Missing sessions, would get a page | 381 | 79 | 72 |
| Sent to a person | 585 | 107 | 141 |
| After: pages with two offers from this seller | 0 | 0 | 0 |
| After: cancelled shows listed again | 0 | 0 | 0 |
| Changes on a second run | 0 | 0 | 0 |
| Stopped half-way, then resumed: same result | yes | yes | yes |
| Half a feed: rows marked missing | 0 | 0 | 0 |
| Planning time | 2.6 s | 0.6 s | 0.8 s |

"Links kept" means the day and time fit. It is not proof that each one is right.

Not simulated: Ticketmaster, the councils and the theatres. Their raw feeds are not stored and could not be read from here. Their faults are shown with fixtures, and their counts below come from the stored rows. The replay reports 0 updates because the catalogues do not keep the previous version of a row; updates are covered by the unit tests.

**Failures.** Every job reported success for 14 days except one run of `sync-theatre-tickets-direct`. That is a fault in itself: a failed theatre read and a failed write both count as success today.

**Job time, 14 days, average / longest (limit 300 s).** Councils 272 / 283 (stops on its own limit with 25 sources left), Gigsberg sweep 223 / 275, Ticketmaster sweep 208 / 251, on-sale 179 / 201, facts check 142 / 199, merge 87 / 99, Spektrix 68 / 80, See Tickets 45 / 49, feed import 39 / 53, StubHub 20 / 23, matchers 7 to 9. The new planner needs about 4 s and 700 MB for all three seller feeds, reading and writing not included.

## 5. Read-only repair plan

Nothing here has been applied. The full list, one line per repair, is `stage-3-repair-plan.csv`, handed over with this branch.

| Repair | See Tickets | Gigsberg | StubHub | Councils | Ticketmaster | Theatres |
|---|---|---|---|---|---|---|
| Add a missing session | 402 | 71 | 89 | | | |
| Attach a link that is on no page | 27 | 23 | 61 | | | |
| Move a link to the right performance | 6 | 2 | 0 | | | |
| Join two copies of one performance | 25 | 4 | 2 | 71 | 9 | |
| Separate two performances wrongly joined | | 1 | | 5 | 13 | |
| Show again (grouped under a dead page) | 3 | | | 4 | 14 | 3 |
| Cancel (its seller cancelled it) | | | | 3 | | |
| Change "cancelled" to "unlisted" | | | | 206 | 89 | 120 |
| **A person decides** | 240 | 155 | 178 | 164 | 106 | 2 |

The plan and the replay count sessions differently: the plan looks at each row alone, while the replay gives one page to one offer.

Read before approving:
- The 845 questions need sorting before anyone works through them; many repeat one pattern (tour names, doors times).
- "Unlisted" does not mean "on sale". Sister Act's 7 go back on sale only after Derby Theatre's system is read again and still lists them.
- About 325 Twist Museum rows stored at 23:00 need their dates read again from Ticketmaster. The cause (a wrong time zone in `dateTime`) is inferred, not confirmed against its API.
- The "add" list includes ordinary club nights. They pass the current import rules; whether to list them all is a business choice.

## 6. Tests that block a release

`npm run release:check` runs all of these, in GitHub and in every Vercel build.
- 59 unit tests on the rules: every example in the brief, repeated, reordered and interrupted imports (stopped after each single write), partial, empty and broken feeds.
- `tests/release/event-identity.test.ts` runs the **real** importers, matchers and merge job. Faults that still exist are marked as known; the check goes red when one is fixed until it is turned into a permanent test.

| Id | Fault still live |
|---|---|
| BL-12 | The merge joins different shows (Queen / Adele, Twist Museum) |
| BL-13 | A theatre's new page address cancels its performances |
| BL-14 | One failed theatre read cancels that show |
| BL-15 | Evening links go to matinee pages (See Tickets and StubHub) |
| BL-16 | The same title in another theatre blocks a listing |
| BL-17 | A vanished council page cancels the event |
| BL-18 | 7pm is made up when Ticketmaster gives no time |
| BL-19 | A wrong-zone start moves the day |

Still open from before: BL-03, BL-04, BL-05, BL-06, BL-09 (no test of the SQL rules) and BL-11.

## 7. Sequence

Each step is its own branch: independent review, GitHub check, your approval, then release. Undo is the previous deployment.

| Step | Change | Data changes |
|---|---|---|
| 3A (this branch) | Rules, planner, tests | none |
| 3B | **Stop new harm.** Theatres and councils: absence no longer cancels, a cancellation holds, theatres keyed on the performance id, failed reads reported. BL-03b, 04, 13, 14, 17 | none; imports write fewer cancellations |
| 3C | Feed import and the three matchers use the shared rules. BL-03a, 05, 15, 16 | new sessions, capped per run, first run report-only |
| 3D | Merge job and facts check use the shared rules; canonical SQL fixed and tested on a real Postgres. BL-06, 09, 11, 12 | one function migration |
| 3E | Ticketmaster dates. BL-18, 19 | dates corrected as rows sync |
| 3F | Offer table (below), filled beside the current columns, then read from | additive migration |
| 3G | Repair, one kind at a time from an approved list, with the old values saved for undo | yes, approved list only |

3B comes first because those jobs run every night and can take genuine shows off sale. In 3B "unlisted" is held as the existing status plus a reason, so no migration is needed; how that is stored is for review.

Proposed for 3F, not in `supabase/migrations`:

```sql
create table event_offers (
  provider text not null, provider_id text not null,
  event_id uuid not null references events(id),
  url text not null, start_at timestamptz, has_time boolean not null,
  said text not null check (said in ('live','cancelled','postponed','absent')), said_at timestamptz not null,
  first_seen_at timestamptz not null default now(), last_seen_at timestamptz not null,
  link_state text not null check (link_state in ('auto','approved','review')),
  primary key (provider, provider_id));
create unique index on event_offers (event_id, provider) where link_state <> 'review';
```

It needs RLS with no public access, and `import_runs` (source, complete, rows read, changes by kind) so a partial run is recorded as partial.

## 8. Running the reports

```
node --import ./tests/release/support/app-imports.mjs scripts/stage3/plan.ts <folder> <out.json>
node --import ./tests/release/support/app-imports.mjs scripts/stage3/replay.ts <folder>
```

The folder holds `events`, `venues`, `map`, `hides` and `offers` as JSON, saved with read-only queries. The scripts have no database or network access.
