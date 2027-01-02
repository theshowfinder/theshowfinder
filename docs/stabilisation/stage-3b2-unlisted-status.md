# Stage 3B-2: an explicit "unlisted" status

**Current branch: `data/stage-3-final-review`; newest counts and release order: `stage-3-final-review.md`.** First built on `data/stage-3b-combined`, together with 3B. **The migration is prepared, not applied**, and nothing writes the new status.

Unlisted means every source that had the show was read in full and no longer lists it, and nobody said it was cancelled. It is not on sale and it is not cancelled.

`src/lib/listingState.ts` is now the one table of what each state means:

| State | In lists, search, sitemap | Official tickets | Resale | Page may be indexed | Markup |
|---|---|---|---|---|---|
| Live | yes | yes | yes | yes | Scheduled |
| Sold out | yes | no | yes | yes | Scheduled, SoldOut |
| Postponed | no | no | no | yes | Postponed |
| Cancelled | no | no | no | no | Cancelled |
| **Unlisted** | no | no | no | no | none: we know neither |

A failed or partial read is not a state. It leaves the last confirmed one.

- The page of an unlisted show opens and says "No longer listed". It never says "cancelled" or "coming soon".
- A status the code does not know is treated as unlisted, never as on sale. Before, it would have been shown as "Coming Soon" with ticket buttons.
- The Ticketmaster rows stored as "cancelled" with a "removed" marker (89 today) already read as unlisted on their own page and still do. The rows are not changed.
- About a dozen places listed "cancelled and postponed" by hand and would have counted a new state as on sale. They now use the shared rule, and a test fails if one is written by hand again.
- The "Tickets available via Gigsberg" badge, the resale badge on cards and the "tickets listed now" wording no longer show for a show that is off, whatever the seller's stock says. The smoke test opens an unlisted show with a highlighted Gigsberg listing.

## Migration 157

It adds the value and changes four database objects:

| Object | Change |
|---|---|
| `link_venue_targets`, `onsale_reissued_ids` | "unlisted" joins the statuses they leave out |
| `claim_free_tickets`, `reserve_paid_tickets` | They refused only cancelled and postponed shows, so an unlisted one could be booked directly. They now name the statuses that may be booked: upcoming, on sale and sold out, the same three as today. Any status added later is refused until someone allows it |

Sold out stays bookable on purpose: it means sold out at the outside seller, and an organiser's own tickets still sell, as now. Sales windows, capacity, limits, discount codes, fees and who may call the functions do not change. `confirm_paid_order` and `void_ticket_order` do not look at the show, so an order already made is still paid, ticketed and refundable.

`tests/release/migration-157.test.ts` (8 tests) runs it on a real Postgres inside the release check, as the one transaction it is, with the definitions production has today (the migration checks their fingerprints itself). It covers free and paid checkout: success, refusal of unlisted, cancelled and postponed, sales window, capacity, limits, discount, and an order made before the show was unlisted. This needs one new development-only package, `@electric-sql/pglite`; it is not part of the site.

**The test found a fault in the version reviewed before:** replacing the view would have dropped its `security_invoker` setting. It is now kept.

If production's definitions have changed by then, the migration stops and changes nothing.

An enum value cannot be removed later. Undo means setting rows back and leaving it unused.

## Order

1. Release this code. Nothing visible changes.
2. Check that release live, then apply migration 157, after approval. Its last line must say `value_added 1`, `true` three times and `0`.
3. Only after that, a later branch lets the theatre, council and Ticketmaster jobs write "unlisted". The rows already stored as cancelled are not touched by any of these steps.
