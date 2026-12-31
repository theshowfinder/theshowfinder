# Stage 1 baseline, 29 December 2026

Measured 14:23-15:00 UK time. Production was only read. Machine-readable page checks: `live-check-2026-12-29.json`.

## Rollback point
- Live commit: `5e744463a076263edd67bee2a66944db623fa6e3` (`main`), tagged `rollback-2026-12-29` on this branch's copy.
- Live Vercel deployment: `dpl_741CcCPo3eC4KWPVREFsMi4tDsAF`. To go back: Vercel > Deployments > that deployment > Promote.
- This branch adds no database change, so going back needs no database step.

## How the site fits together
| Area | Main code | Overlap or risk |
|---|---|---|
| Importing | `ticketmasterSweep`, `gigsbergSweep`, `seeTicketsCatalogue`, `stubhubCatalogue`, `feedEventImport`, `councilEvents`, `spektrixImport`, `organiserPublish` | 20 source files write to `events`; at least 5 can set `cancelled`. No shared rule for who may change status |
| Same show or not | `venueFamily.isSameShow` (merge, council), `feedImportRules.skipReason` (feeds), `gigsbergMatchScoring`, `seeTicketsMatchRules`, `timePairs`, `multiDay`, SQL view `event_canonical_base` | Several rules with different ideas of time: 45 min in one, whole day in another, 90 min-2 h in SQL |
| Merging | `venueFamilyMerge` (moves links, sets `merged_into`), `event_canonical_map` (groups only), `listing_hides` | Three ways to hide a copy, each checked separately by pages and sitemap |
| Seller links | `eventOffers`, event page `buildProviders`, `outboundGuard`, `outboundHandler`, `affiliate` | Good safeguards: allowed sites per seller, tracked only on a marked click |
| Database errors | `dbResult.withDbRetry` | Used for main lookups; most secondary lookups ignore errors |
| Caching | Event, venue and artist pages 7 days; `changedPages` rebuilds changed ones through `take_changed_event_pages` | One caller (`refresh-listings`, twice a day), capped at 1,000 |
| Scheduled jobs | 58 schedules, 49 jobs in `vercel.json`; `jobRuns` records each | A job can record `ok` while its work fails (see BL-10) |
| Pages | `events/[slug]`, `venues/[slug]`, `artists/[slug]`, `cities/[city]` and sub-pages | `pageValue` is the shared index rule for pages and sitemap |
| News | `sync-city-news`, `newsStoriesJob`, `newsStoriesData` | |
| Sitemap, robots, canonicals | `app/sitemap.ts`, `public/robots.txt`, each page's metadata | `check-seo-files` (build) and `seo-files-check` (every 3 h) already guard robots and the sitemap |
| Tickets | `api/tickets/checkout` > `reserve_paid_tickets` > Stripe > `api/stripe/tickets-webhook` > `confirm_paid_order` | Signed, issued once, private token |
| Advertising | `/advertise` > `api/advertise/applications` > Stripe > `api/stripe/webhook` > `local_businesses` | Separate Stripe key from tickets. Page load checked; payment not tested here |

## Code
| Check | Before this branch | On this branch |
|---|---|---|
| Unit tests | 1,634 of 1,634 pass | the same |
| Types | 2 errors, both in test files (`next build` skips those) | 0 |
| Lint | 1 error, 22 warnings | 0 errors, 22 warnings |
| Production build | Passes (last: about 1 min 20 s on Vercel) | Passes against fixtures |
| Checks that run before a release | robots/noindex check only; no GitHub workflow | see `release-check.md` |

## Live data
| Measure | Value |
|---|---|
| Upcoming live events (not merged, not add-ons) | 47,207 at 3,456 venues |
| By type | concert 15,136; theatre 12,532; local 10,456; comedy 5,919; family 1,676; sports 1,488 |
| Events with each seller | Ticketmaster 27,965; See Tickets 13,502; own/council 11,539; Theatre Tickets Direct 8,793; Gigsberg 3,692; StubHub 3,022 |
| Sellers per event | none 203; one 30,798; two 11,600; three 3,909; four 697 |
| Events with a face-value price | 16,670 (35%) |
| Upcoming cancelled / merged copies | 802 / 2,362 |
| Same title, venue and minute listed twice | 1 |
| Same title, venue and day at different times | 4,646 groups (normal for matinee + evening) |
| Seller listings not matched | See Tickets 2,881; Gigsberg 583 (plus 645 pending); StubHub 129 |
| Waiting for a person to review | See Tickets 104; Gigsberg 73; StubHub 184 |
| Site invariants | seller date mismatch 4; time pairs pending 1; listed duplicates 1; the other 4 are 0 |

The 203 with no direct seller link are 183 from See Tickets and 20 from StubHub. The site's own health check does not
count them as faults, because those pages lead with resale searches.

## Live pages
- Sitemap: 18,780 addresses, all unique. Events 11,416; artists 3,291; venues 2,943; city sub-pages 707; news 217;
  West End 126; cities 40; other 40.
- 82 random sitemap pages across 12 types: all 200, all indexable, all with their own canonical address and a heading.
- 6 made-up addresses (event, venue, artist, city, news, page): all a genuine 404.
- Median response by type 66-991 ms; slowest 4.1 s (a city sub-page that was not cached).
- `/sitemap.xml` answered 403 once to a plain command-line request at 14:26, then 200 on every later try. Cause unknown.
- This morning's larger check (600 sitemap pages) found 18 add-on addresses that are 404 and 4 that are noindex.

## Jobs, last 7 days
- 48 jobs recorded; no failed run. One run never finished: `sync-theatre-tickets-direct`, 26 Dec 03:40.
- Closest to the 5-minute limit: `sync-council-events` typically 272 s, longest 281 s; `sync-ticketmaster-sweep` longest
  251 s; `sync-gigsberg-sweep` longest 247 s.
- Ticketmaster lap finished 29 Dec 12:23, Gigsberg lap 29 Dec 01:53. All 50 council sources read within 48 h.
- **Pages waiting to be rebuilt: about 29,000 of 48,262 (estimate).** Exact: 18,655 have never been through the queue.
  The rest comes from a 3,140-event sample, where 60% were waiting. All 14 runs in the last 7 days rebuilt their maximum of 1,000, so the queue never emptied.

## Not known
- Google index counts and rankings: Search Console was not opened.
- How many visitors saw a stale page because of the rebuild queue.
- Whether the SQL grouping rules are right beyond the counts above: they are not covered by the release check.
- Behaviour on a Vercel preview: none was made. Preview also shares the live database address and email key, so it is
  not isolated today.

## Backlog, by impact
| Id | Fault | Evidence |
|---|---|---|
| BL-08 | The page rebuild queue is far behind and takes rows in no set order, so a cancellation or new date can stay hidden behind an old cached page for up to 7 days | Measured above. `take_changed_event_pages` has a limit and no order |
| BL-03 | Cancelled shows come back: (a) StubHub, See Tickets and Gigsberg imports only compare with live shows; (b) a council refresh writes `upcoming` over a cancellation | Both reproduced. 11 council listings live today where every matching Ticketmaster show that day is cancelled |
| BL-04 | The "site changed, remove nothing" stop only starts at the 10th page, so up to 9 shows are cancelled first | Reproduced. Matches 7 Brighton cancellations on 29 Dec |
| BL-10 | Jobs report `ok` when work inside them fails: `festival-lineups` gets "401" from its AI service, `import-feed-events` hits the same duplicate See Tickets row (44353204944) daily | Runtime errors since 11 Dec and 24 Dec |
| BL-09 | No automated test of the SQL rules, and Preview is not isolated | See "Not known" |
| BL-06 | A copy that is grouped but not merged loses its StubHub or Theatre Tickets Direct link | Reproduced; 1 live case |
| BL-05 | If only a feed sells a matinee and an evening, the second is skipped as a duplicate | Reproduced; 0 live See Tickets cases today |

BL-03 to BL-06 have fixtures in `tests/release`. BL-08 to BL-10 do not.

### Fixed on `fix/false-404-noindex` (29 Dec 2026)
| Id | Fault | Now |
|---|---|---|
| BL-01 | A failed secondary lookup made a good event, artist, venue or city page noindex or empty, and that copy was cached for up to 7 days | The lookups go through `src/lib/criticalRead.ts`: a failure is a 5xx (or the last good copy), never cached |
| BL-02 | A news story answered 404 during a database error | 5xx while it lasts |

Also found and fixed: pages refreshed by a scheduled job answered 500 if the database then failed; and venue pages were
never refreshed by `refresh-listings` at all (the address was given with `'layout'`, which matches nothing). A venue's
second and later list pages still wait for their weekly refresh.

Both are permanent tests in `tests/release`, for event, artist, venue, city, city category and news pages.

### Fixed on `fix/sitemap-canonical-schema` (Stage 2B, 29 Dec 2026)
| Fault | Now |
|---|---|
| BL-07: the sitemap listed 18 add-on pages (404) and 77 noindex pages (56 of them only because the event page forgot the StubHub price) | One rule, `eventPageIndexable` in `pageValue.ts`, for the page's robots tag and the sitemap |
| A failed or short lookup silently changed the sitemap (duplicates in; West End, organisers or artists out) | Any failure throws and the last good sitemap stays; events, venues and artists are checked against the database's own count |
| News was read with one request (1,000 rows at most; 898 stories so far) | Headline stories only, read to the end |
| Copies pointing at each other: neither page could be indexed | `listingTarget.ts` follows merges, hides and groups to the page that opens, for redirects, canonical and sitemap |
| A removed gig's address went to any show with the same name, in any town | A 404, attractions included, unless a replacement is recorded: a search alias, the same Ticketmaster id under a new name, or a merged or hidden copy that names the listing kept |
| Event markup: InStock on cancelled shows, postponed shown as going ahead, the venue named as organiser | Only facts we hold (`jsonld.ts`); no offer unless there is somewhere to buy |
| Event markup: a seller's single time given as the start (Two Door Cinema Club, AO Arena: 18:00 is doors) and any seller link given as InStock | The time only when `timeTruth.ts` says it is the start, else the date; InStock only for our own counted tickets; SoldOut only where a seller lists the show |
| The sitemap and the page read different facts: doors times in the text, copies left standing alone when the listing they were merged into was cancelled | Same helpers and same trail for both; tested in both directions |

Where the sitemap and the pages differ on purpose:
- Season and month pages (`/cities/Hull/december-2026`) are listed only if they will still have enough shows tomorrow, because the sitemap is a day old before it is replaced.
- Shows that have already begun leave the sitemap at once; their pages stay as they are for six hours.
- A postponed show's page may stay in Google, but it is not put forward.
- Artist pages are put forward from two dates (or when featured), though a page with one date and a photo may be indexed.
- Council and tourism listings are in neither.
| `partners`, `promoters`, `on-sale-this-week/[slug]`, `west-end/[show]`, `hot-tickets`, `gigsberg`: a failure read as "gone" or "empty" | `criticalRead`, with outage tests |

New in the backlog:
| Id | Fault | Evidence |
|---|---|---|
| BL-11 | `refresh_event_canonical` can pick a merged or hidden listing as the main one of a group, so the live copy is missing from every list on the site (its page and the sitemap are now right) | 25 live unmerged copies on 29 Dec. For Stage 3 |
| BL-12 | A few merges join different shows | Candlelight "Queen" (9 Jan) into "Adele" (12 Feb), St Machar's Cathedral, Aberdeen; Candlelight "Fleetwood Mac" (6 Feb) into "Michael Jackson" (4 Dec), Southampton; "Portsmouth100: Albert Road Panorama" into "Portsmouth v Stoke City". For Stage 3 |
