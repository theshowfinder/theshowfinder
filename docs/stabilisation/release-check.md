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

## What stops a release
1. **Active as soon as this branch reaches `main`:** `vercel.json` runs `release:gate` before the build. If it fails, the
   build fails, Vercel never points the domain at it, and the previous version stays live.
2. **Needs switching on (Chris):** the smoke test runs on GitHub, and Vercel does not wait for it until this is set:
   - Vercel > theshowfinder > Settings > Environments > Production: check that automatic domain assignment is on.
   - Vercel > theshowfinder > Settings > Build and Deployment > Deployment Checks > Add Checks > GitHub > `release-check`.
     It appears in the list after the workflow has run once.
   - Optional, GitHub > Settings > Rules: protect `main` and require `release-check`. This also ends direct pushes to
     `main`, so changes would go through a pull request.

A held release can still be forced from the deployment's page in Vercel (Force Promote).

## Known failures
`knownFailure('BL-..', ...)` marks a fault that exists today, written as the behaviour we want. It is listed on every run.
If the fault is fixed the run goes red until the call is changed to `test` (or `check` in the smoke test), so the fix is
then protected. Never add one to get a release through: a new failure is a reason not to release.

## Limits
- The stand-in database does not run SQL. The rules in `supabase/*.sql` (duplicate grouping, ticket reservation, page
  refresh queue) are copied in simplified form, so a bad migration is not caught.
- Vercel's own layers (CDN, firewall, scheduled jobs) are not covered. Buttons that need JavaScript are not clicked.
- Lint allows the 22 warnings that existed on 29 Dec 2026; a new one fails.
