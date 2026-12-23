IMPORTANT: Never change git config. Always commit as user "theshowfinder" with email "chris.spence73@gmail.com". Never use co-authored-by or any other author.

@AGENTS.md

## Site principles (Chris, 18 Dec 2026)

The site must always be factual, clean, useful, intuitive and up to date. Never show or promise anything we don't hold:
- Titles, descriptions, FAQs and buttons say only what the page has (no "Set Times" without real set times; no times,
  prices or claims that are guessed). If something isn't known, say so plainly.
- No dead ends: no empty boxes, no buttons that lead to nothing, no stale "on sale" or "tickets listed" badges.
- Cancelled, postponed, sold-out and past shows are shown as such.
- Every change that adds data to a page must keep it correct over time, and the facts check (cron facts-check,
  src/lib/factsCheck.ts, health panel and alert email) must be extended to monitor it.

## Database migrations (Supabase)

Migrations live in `supabase/migration_NNN_<name>.sql` and are applied by hand to the live project. From 30 Oct 2026 Supabase no longer auto-grants API access to new tables in `public`, so every migration that creates a table, view or materialized view must grant it in the same file:

```sql
grant select, insert, update, delete on public.<name> to service_role;   -- always (server code, crons, admin)
-- Only if the public site reads it directly with the anon key:
grant select on public.<name> to anon, authenticated;
```

Server-only tables (state, logs, admin) get the service_role grant only, plus RLS enabled. `npm test` (src/lib/migrationGrants.test.ts) fails if a migration from 079 onwards is missing the service_role grant.


## Geoff's reports become rules (Chris, 23 Dec 2026)
Geoff checks show pages against arena, promoter and venue websites. Every pattern he finds is fixed across the whole
site by a rule (facts check, importer or page logic), not one show at a time, and gets a test. So far:
- Ticketmaster's single time is often doors; premium packages give an arrival time. Only a time we know is the start
  is called the start (src/lib/timeTruth.ts).
- Seller + council listings of one show 15 min-2 h apart: earlier = doors, later = start (src/lib/timePairs.ts,
  facts check step 6, migration 151).
- Tourism listings naming only the town: never give that venue an address; take the venue from the title
  (src/lib/townOnlyVenue.ts).
