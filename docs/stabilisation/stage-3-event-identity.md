# Stage 3: event identity, imports and reconciliation

**Current branch: `data/stage-3-final-review`; newest counts and release order: `stage-3-final-review.md`.** First built on `data/event-identity-foundation`, from the live Stage 2B release `566cd0e`. Measured on 31 December 2026, read-only.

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
1. An id belongs to one source: this theatre, this site, this seller. The provider's full performance id is kept character for character. The same id is the same offer, whatever happened to its title, date or address.
2. A web address is not a performance id. One can carry several performances or be reused, so council rows are marked as addresses and need the same start as well.
3. Another day, building, entry kind, or a title that names something else is a different performance. A title alone never joins anything.
4. **Two different times are one performance only when a source says one is the doors.** The size of the gap proves nothing. One seller's two starts, or two stated starts, are two performances. Two sources with unlabelled times are a question.
5. Over 90 minutes apart is another performance when any one source lists two that day. If nobody does, it is a question.
6. A listing with no time joins only when that day has a single performance.
   "Midnight" and 23:59 are how feeds write "no time given" (See Tickets: Tom Jones at Pier Head, every festival).
7. A match is played once a day, so two times or two close days are a question, not two matches.
8. A row goes on its one possible page. Two possible pages are a question, never "the first that fits".
9. Uncertain is never acted on.
10. A building whose name is only a common word plus its town ("Derby Theatre", "The Courtyard Theatre") matches only a name that holds all of it. Before, "Derby Theatre" was reduced to "theatre" and matched every theatre in Derby; 67 venues were affected. The live merge job still has this fault (BL-20, step 3D).
11. Buses, coaches, parking, camping and lockers are not admission and never count as a performance.

Precedence, highest first: set by hand, organiser, league fixture list, theatre box office (Spektrix), Ticketmaster, See Tickets, Gigsberg and StubHub, council sites. Every claim records who said it (source and performance id), when we **first** heard it, the source's own date if it gives one, and whether we asked the seller directly or read a feed. Import order never matters.

- **Four separate states:** cancelled or postponed (someone said so), unlisted (every source that had it was read in full and no longer lists it), sold out (still on), and could not read (nothing changes, the last confirmed status stays).
- **A newer cancellation beats an older "it is on", even from a higher source.** The higher source's claim is old news. It is shown as cancelled and flagged for a person.
- **It is undone only with proof:** the same source, or one at least as high, saying so later, either asked directly or with its own newer date, or a person. A feed that still carries the show is not proof, however late it is read.
- **Silence counts only inside one source, and one show.** One theatre's read says nothing about another's. If one show's dates cannot be read, only that show is left alone; if we cannot tell which show a row belongs to, it is left alone too.
- **One seller id on several of our pages, or given twice by the source with different details, is only ever a question.** Nothing is updated, attached, created or marked absent for it.
- A read holding under 70% of what we have from that source is rejected whole: none of its rows are used and the run is recorded as failed.
- **Start:** a time set by hand stays, and a seller's later change is flagged. Otherwise the highest source that gives a time, and among equals the latest by its own date.
- **Booking link:** each seller keeps its own link on the performance it sells. Council pages inform; they are not sellers.
- **Run record:** reads that failed, writes that failed and writes never tried are recorded. "ok" means everything was read and written.

URLs: the rules keep the stored row, so its address stays. New addresses appear only for sessions that have no page.

**Are today's ids safe?** Checked on all 50,154 future events (`scripts/stage3/identifiers.ts`). No two performances share an id.

| Provider | Full provider id | Number part only | Address only | Id on two events |
|---|---|---|---|---|
| Ticketmaster | 28,875 | | | 0 |
| See Tickets | 6,843 | | 247 | 0 |
| Gigsberg | 668 | | 1 | 0 |
| StubHub | 356 | | | 4 |
| Theatres | 518 | 100 | | 0 |
| Councils | | | 12,471 | 0 |

- The 4 StubHub repeats are one match each, listed under its old and new date.
- HOME's 100 rows hold only the number. In the 518 full ids at the other two theatres every number is unique too, but the full id should be stored (3B does).
- A council page's first performance uses the page address alone. When that performance passes, the next one takes over the address, so the row then means a different show time.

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
| Before: link on another performance or day | 202 | 37 | 59 |
| Before: link on a cancelled page | 15 | 11 | 6 |
| Links kept as they are | 11,349 | 3,507 | 3,151 |
| of those, times differ and nothing says which is the doors | 124 | 43 | 27 |
| Attached to a page we have | 23 | 27 | 69 |
| Missing sessions, would get a page | 392 | 78 | 71 |
| Sent to a person | 599 | 112 | 151 |
| After: pages with two offers from this seller | 0 | 0 | 0 |
| After: cancelled shows listed again | 0 | 0 | 0 |
| Changes on a second run | 0 | 0 | 0 |
| Stopped half-way, then resumed: same result | yes | yes | yes |
| Half a feed: rows marked missing | 0 | 0 | 0 |
| Planning time | 2.8 s | 0.7 s | 1.0 s |

"Links kept" means the day fits and the times are not far apart. It is not proof that each one is right.

Not simulated here: Ticketmaster, the councils and the theatres, whose raw feeds are not stored. The theatres and councils have since been run report-only against the real sites: see `stage-3b-theatre-council-safety.md`. Their faults are shown with fixtures, and their counts below come from the stored rows. The replay reports 0 updates because the catalogues do not keep the previous version of a row; updates are covered by the unit tests.

**Failures.** Every job reported success for 14 days except one run of `sync-theatre-tickets-direct`. That is a fault in itself: a failed theatre read and a failed write both count as success today.

**Job time, 14 days, average / longest (limit 300 s).** Councils 272 / 283 (stops on its own limit with 25 sources left), Gigsberg sweep 223 / 275, Ticketmaster sweep 208 / 251, on-sale 179 / 201, facts check 142 / 199, merge 87 / 99, Spektrix 68 / 80, See Tickets 45 / 49, feed import 39 / 53, StubHub 20 / 23, matchers 7 to 9. The new planner needs about 4 s and 700 MB for all three seller feeds, reading and writing not included.

## 5. Read-only repair plan

Nothing here has been applied **or approved**. The full list, one line per repair, is `stage-3-repair-plan.csv`, handed over with this branch.

| Order | Candidate | See Tickets | Gigsberg | StubHub | Councils | Ticketmaster | Theatres | Total |
|---|---|---|---|---|---|---|---|---|
| 1 | **Take off a resale copy of a cancelled show** | | | 4 | | | | 4 |
| 1 | Show again (grouped under a dead page) | 3 | | | 2 | 14 | 3 | 22 |
| 1 | Separate two performances wrongly joined | | 1 | | 5 | 6 | | 12 |
| 2 | **Check a cancellation with its source** | | | | 208 | 89 | 120 | 417 |
| 3 | Move a link to the right performance | 5 | 2 | | | | | 7 |
| 3 | Attach a link that is on no page | 14 | 25 | 53 | | | | 92 |
| 4, 5 | Join copies of one performance | 9 | 4 | 1 | 71 | 9 | | 94 |
| 6 | Add a missing session | 384 | 53 | 87 | | | | 524 |
| 7 | Second offer for a session being added | 3 | 12 | 2 | | | | 17 |
| 7 | **A person decides** (one row is a hand-made page) | 309 | 163 | 186 | 402 | 158 | 5 | 1,224 |

2,413 lines, on a snapshot taken at midday on 31 December. The plan and the replay count sessions differently: the replay takes one seller at a time and does not hold back late starts.

**What the CSV review changed**

| Point | Now | Tested on |
|---|---|---|
| Cancelled, postponed, unlisted and hidden rows | Searched before anything is added. Found there: a question, "do not add" (7 lines) | Thy Art Is Murder, Gigsberg 311238 and row 56f5f5bb |
| Transport, parking, camping | Never a session, never taken out of the show they are folded into | Ronan Keating bus, 7677508f |
| Joins | Settled as a group. One page is kept only when every page is the same performance as every other; otherwise one question. No page is told to go two ways | Art History's Funniest Bits, ca916c52 and its two HOME pages |
| Duplicates inside the additions | One page, the others listed as second offers (17) | The Vaselines, The Devout, EGG LDN |
| No-time joins | The page kept always has its own stated time. None is made up | 31 checked, below |
| Late and missing starts | Added only when the feed's text, or the club's other nights, back up 11pm | 21 checked, below |
| Before applying | `mayApply` refuses a line unless a person approved that line, every row is exactly as it was when planned, and its source was asked within 24 hours and says "live". `undoOf` keeps the old values. Nothing calls either yet | unit tests |

- **The See Tickets pairs.** The Vaselines (45130254589 / 45130254596) and The Devout have different prices for the same performance, so they look like two allocations. The EGG LDN pair is identical. See Tickets refuses our server, so its site could not be asked. Either way it is one page, and a person picks the offer.
- **The 31 no-time joins.** 23 could be checked with the theatre itself (HOME, Nottingham Playhouse): 22 confirmed as the only performance that day, at the time on the page. *Dragged to the Musicals* has two (18:00 and 19:30) and is now a question. Five more (Connexin Live, Queen Margaret Union, Royal Concert Hall, SLAY, AO Arena) rest on one seller's stated time. *Professor Elemental* would have moved a stated 12:05 into a page with no time and is a question. The last two lines were the two competing instructions for Art History.
- **The 21 late starts.** The feed states 23:00 in full, it is not a filler. The EGG LDN nights are confirmed by "11PM - 6AM" in the feed's own text. Of the 21, 4 are still added, 1 is a second offer, and 16 are questions: 11 EGG LDN nights that may be rooms or allocations of the same night, and 5 times that nothing backs up (The Intersphere, Beave, One Direction VS 5 Seconds of Summer, Devil's House, 1-800 Girls).

**Acceptance test: Hear'Say & Liberty X (reported 1 January 2027).** The promoters cancelled the whole 2027 tour. Ticketmaster's rows are cancelled, but StubHub's own copies of Brighton, Cardiff, Glasgow and London stayed on sale. The plan had missed them: it looked for copies of a cancelled show only among council listings, and it took "The O2" and "The O2 Arena" for two buildings.
- **New rule:** a copy of a performance follows a higher source's cancellation recorded on another page. It keeps its page, its link and the record of who cancelled it. It comes back only if that source puts the show back. Resale copies of shows that are on are untouched, and so is a copy when Ticketmaster has relisted the night under a new id.
- **On all 50,114 future events the plan finds exactly these four.** It also asks about Newcastle (4 May), where Ticketmaster's separate premium tickets are still on sale for the cancelled show.
- StubHub dropped all five of its dates from its feed on 4 December. Nothing acted on that. 3C has to.
- The same tour is run through the real feed import. It failed until Stage 3C (BL-03a, BL-21) and passes there.

Read before approving:
- The 1,224 questions still need sorting; many repeat one pattern (tour names, doors times). About 150 are new: pairs of pages from one seller with the same start, which the old plan did not mention.
- **The 415 rows stored as cancelled without a reason are candidates, nothing more.** A vanished page, a failed read and a real cancellation were all stored the same way, so the stored status is not evidence either way. Each needs its source asked again. Two more are on sale here while the seller's row is stored as cancelled. Sister Act's 7 are among the 415. The 120 theatre rows have been checked since: only those 7 are shows to bring back.
- About 325 Twist Museum rows stored at 23:00 need their dates read again from Ticketmaster. The cause (a wrong time zone in `dateTime`) is inferred, not confirmed against its API.
- The "add" list includes ordinary club nights. They pass the current import rules; whether to list them all is a business choice.

## 6. Tests that block a release

`npm run release:check` runs all of these, in GitHub and in every Vercel build.
- 115 unit tests on the rules: every example in the brief, the cases from the independent review, repeated, reordered and interrupted imports (stopped after each single write), partial, empty and broken feeds.
- `tests/release/event-identity.test.ts` runs the **real** importers, matchers and merge job. Faults that still exist are marked as known; the check goes red when one is fixed until it is turned into a permanent test.

| Id | Fault still live |
|---|---|
| BL-12 | The merge joins different shows (Queen / Adele, Twist Museum) |
| BL-15 | Evening links go to matinee pages (See Tickets and StubHub) |
| BL-16 | The same title in another theatre blocks a listing |
| BL-18 | 7pm is made up when Ticketmaster gives no time |
| BL-19 | A wrong-zone start moves the day |
| BL-21 | A resale copy already on sale stays on sale after Ticketmaster cancels the show |
| BL-20 | The live merge treats any theatre in a town as "Derby Theatre" (no test yet; fixed in the shared rules) |

Fixed in 3B: BL-03b, 04, 13, 14, 17. Fixed in 3C: BL-03a, 05, 15, 16, 21. Fixed in 3D: BL-06, 09 (canonical SQL), 11, 12, 20. Left for 3E: BL-18, 19.

## 7. Sequence

Each step is its own branch: independent review, GitHub check, your approval, then release. Undo is the previous deployment.

| Step | Change | Data changes |
|---|---|---|
| 3A (this branch) | Rules, planner, tests | none |
| 3B | **Stop new harm.** Theatres and councils: silence no longer cancels, a cancellation holds, theatres keyed on the performance id, failed reads and writes reported. BL-03b, 04, 13, 14, 17. Branch `data/stage-3b-combined` | none; imports write fewer cancellations |
| 3B-2 | An explicit "unlisted" status, read the same way by booking, discovery, sitemap and markup. Same branch | one additive migration, reviewed on its own |
| 3C | Feed import and the three matchers use the shared rules. BL-03a, 05, 15, 16, 21 | new sessions, capped per run, first run report-only |
| 3D | Merge job and facts check use the shared rules; canonical SQL fixed and tested on a real Postgres. BL-06, 09, 11, 12 | one function migration |
| 3E | Ticketmaster dates. BL-18, 19 | dates corrected as rows sync |
| 3F | Offer table (below), filled beside the current columns, then read from | additive migration |
| 3G | Repair, one kind at a time from an approved list, with the old values saved for undo | yes, approved list only |

3B comes first because those jobs run every night and can take genuine shows off sale. Until 3B-2 is live, a show its source no longer lists keeps its last confirmed status and is reported. It is not stored as cancelled.

Proposed for 3F, not in `supabase/migrations`:

```sql
create table event_offers (
  provider text not null, source text not null, provider_id text not null, production_id text,
  event_id uuid not null references events(id),
  url text not null, start_at timestamptz, has_time boolean not null,
  said text not null check (said in ('live','sold_out','cancelled','postponed','absent')),
  since timestamptz not null, source_at timestamptz, via text not null check (via in ('direct','feed','person')),
  first_seen_at timestamptz not null default now(), last_seen_at timestamptz not null,
  link_state text not null check (link_state in ('auto','approved','review')),
  primary key (provider, source, provider_id));
create unique index on event_offers (event_id, provider, source) where link_state <> 'review';
```

It needs RLS with no public access, and `import_runs` (source, complete, rows read, changes by kind) so a partial run is recorded as partial.

## 8. Running the reports

```
node --import ./tests/release/support/app-imports.mjs scripts/stage3/plan.ts <folder> <out.json>
node --import ./tests/release/support/app-imports.mjs scripts/stage3/seller-replay.ts <folder> [report.json]   # needs catalogues.json too (Stage 3C)
node --import ./tests/release/support/app-imports.mjs scripts/stage3/identifiers.ts <folder>
```

The folder holds `events`, `venues`, `map`, `hides` and `offers` as JSON, saved with read-only queries, and optionally `checked`: the starts a page's own seller gave when asked. The scripts have no database or network access.
