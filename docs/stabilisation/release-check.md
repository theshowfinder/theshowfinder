# Release check

| Command | What it runs | Where | Time |
|---|---|---|---|
| `npm run release:check` | Lint, types, unit tests, known-issue fixtures, isolated build and smoke test | GitHub, on every push; or on your Mac before a push | about 2 min |
| `npm run release:gate` | The same without the build and smoke test | Inside every Vercel build, before `next build` | about 1 min 20 s |
| `npm run test:smoke` | Only the isolated build and smoke test | Anywhere | about 1 min |
| `node scripts/release/live-baseline.mjs 8` | Reads the LIVE sitemap and opens 8 random pages per type, one at a time | By hand, after a release | about 2 min |

## What is isolated
The smoke test builds the real site against an invented one (`tests/release/support`). The database, Stripe and Resend
are stand-ins on the same machine, and any other outside request is refused and fails the run. `/out/` redirects are
read, never followed. Real keys in `.env.local` are blanked for the run.

The checks never see the project's own settings (keys, limits), so a live build and GitHub give the same answer.

It writes to `.next`, so stop `npm run dev` first and run `npm run build` before using `npm start` again.

## Database failures on public pages
A lookup that decides whether a page exists, is indexed or looks empty must use `criticalRead` (or `withDbRetry`), so a
failure is an error and never "nothing found". Only a confirmed "0 rows", or a list read past its last row, counts as nothing found (`dbResult.ts`).
Decorative strips may stay lenient. Scheduled jobs refresh pages with `refreshPage`, never `revalidatePath`: it keeps the
old page up until the new one is built. The smoke test breaks each table in
turn (`OUTAGES` in `smoke.mjs`), expects a 5xx, restores it and expects the right page. Add new page types there.

## Sitemap
The smoke test opens every address in the fixture sitemap and expects 200, indexable, own canonical. A new page type goes in
the sitemap only through the same rule its robots tag uses.

## What stops a release
1. **Active as soon as this branch reaches `main`:** `vercel.json` runs `release:gate` before the build. If it fails, the
   build fails, Vercel never points the domain at it, and the previous version stays live.
2. **On since 29 Dec 2026:** Vercel waits for GitHub's `release-check` (with the smoke test) before production. The settings are:
   - Vercel > theshowfinder > Settings > Environments > Production: check that automatic domain assignment is on.
   - Vercel > theshowfinder > Settings > Build and Deployment > Deployment Checks > Add Checks > GitHub > `release-check`.
     It appears in the list after the workflow has run once.
   - Optional, GitHub > Settings > Rules: protect `main` and require `release-check`. This also ends direct pushes to
     `main`, so changes would go through a pull request.

A held release can still be forced from the deployment's page in Vercel (Force Promote).

## Known failures
`knownFailure('BL-..', ...)` marks a fault that exists today, written as the behaviour we want. It is listed on every run.
If the fault is fixed the run goes red until the call is changed to `test`, so the fix is then protected. The smoke test has
none left. Never add one to get a release through: a new failure is a reason not to release.

## Limits
- The stand-in database does not run SQL. The rules in `supabase/*.sql` (duplicate grouping, ticket reservation, page
  refresh queue) are copied in simplified form, so a bad migration is not caught.
- Vercel's own layers (CDN, firewall, scheduled jobs) are not covered. Buttons that need JavaScript are not clicked.
- Lint allows the 22 warnings that existed on 29 Dec 2026; a new one fails.
