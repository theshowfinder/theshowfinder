# Stage 3B-2: an explicit "unlisted" status

Branch `data/unlisted-status`, on top of `data/event-identity-foundation`. For separate review. **The migration is prepared, not applied**, and nothing writes the new status.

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

## Migration 157

It adds the value and teaches it to the two database objects that name the *dead* statuses (`link_venue_targets`, `onsale_reissued_ids`). The public lists name the *live* ones, so they need no change. It was run twice on a throwaway Postgres 16 with copies of the live definitions (live is 17.6), in one transaction. Both edits match the live definitions, checked read-only.

An enum value cannot be removed later. Undo means setting rows back and leaving it unused.

## Order

1. Release this code. Nothing visible changes.
2. Apply migration 157, after approval.
3. A later branch lets the theatre, council and Ticketmaster jobs write "unlisted". The rows already stored as cancelled are not touched by any of these steps.
