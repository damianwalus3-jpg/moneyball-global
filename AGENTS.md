# Project Instructions

## Production architecture
- Use Cloudflare D1 as the primary backend for active production application routes. Current D1 databases are `DB`, `PREDICTIONS_A`, `PREDICTIONS_B` and the provider-odds database binding.
- Keep active UI queries and mutations on `src/lib/queries.ts`, `src/lib/d1-api.ts` and owner-scoped `/api/d1/*` endpoints. Do not import `legacy-queries.ts` or `src/lib/db.ts` into new active routes.
- Supabase is retained as a legacy source and rollback path during staged migration. Never reset, drop, disable, truncate or overwrite production Supabase data. Do not claim cutover complete until `production_cutover=true`, `user_data_migrated=true`, all route/auth checks, Android end-to-end validation and rollback proof are complete.
- Preserve owner isolation on every D1 read and write. Validate session ownership server-side; never trust an owner ID supplied by the browser.

## Moneyball invariants
- Preserve the strict probability rule: **greater than 65%**, not greater-than-or-equal.
- Preserve expected value minimum **+3%** for ordinary coupon eligibility.
- JACKPOT has stricter, type-specific gates: **P >=75% and EV >=+5% on every leg**, fresh confirmed pre-match odds, **3–20 distinct legs**, and combined AKO **2.80–3.00** (target 2.90). The type-specific JACKPOT gates override the ordinary +3% rule.
- Use the fixed **€5 virtual stake** for new selections/coupons. The application must never place real-money bets.
- Preserve fresh confirmed pre-match odds and the immutable first-confirmed quote per match/market/selection. Do not replace a locked price with a later quote.
- Keep MAIN as a single, MEGA as three distinct matches and JACKPOT as its variable-leg AKO optimizer in the 2.80–3.00 target band.
- Keep geographic Europe and senior men's eligibility rules. API-Football may supply eligible domestic leagues/cups and UEFA competitions; women's, youth, reserve and development teams/competitions remain excluded.
- Do not invent missing xG, odds, lineups, injuries, results or model probabilities. Missing evidence must stay explicitly unavailable.
- Automatic result settlement must keep its independent-source confirmation rule. Do not settle on a single feed, a status mismatch or a score disagreement.

## Provider and secret boundaries
- API-Football keeps its existing fixture/history/odds tasks. Its paid key is saved locally in the user's browser; never ask the user to paste it into chat or commit it to source.
- FootyNomad and ESPN keep their independent result-confirmation responsibilities. Do not combine their feeds in a way that removes the agreement requirement.
- Do not introduce paid APIs, new keys or providers without explicit approval.
- Never commit passwords, D1 setup/recovery codes, Supabase service-role keys, tokens or other secrets.

## Data and backups
- Keep the existing Cloudflare Worker, D1 databases and Supabase rollback project. Do not create a replacement app/database.
- Preserve historical predictions, coupons, coupon legs, odds snapshots, results and bankroll rows. Never rewrite historical amounts to match new stake defaults.
- D1 JSON backup includes operational data, both prediction shards and Tracker audit; it deliberately excludes the raw provider-odds cache from the separate ODDS database. Do not call it a full four-database backup.
- Restore must remain owner-scoped, idempotent and non-overwriting.

## Development and verification
- User works from Android; provide cloud/mobile-friendly changes and verification steps. Do not require a desktop or self-hosted runner.
- Keep `main` buildable; use a feature branch and PR, never force-push or rewrite published history.
- Run the relevant tests, TypeScript checks and production build before merge. Verify Cloudflare deployment separately from GitHub CI.
- Do not claim production E2E success from CI alone; signed-in Android checks are required for login, scan, odds, coupons, settlement, backup restore, owner isolation and rollback.
